// refusal-copy.test.ts — R6 fix pass 3, gap 1. Two obligations:
//
//   1. the resolver never emits server prose, for ANY code; and
//   2. the code list stays equal to the server's own `statusCode()` map, so a
//      new non-engine code cannot arrive without copy. That map lives in
//      `@/server/api-v1/http.ts`, which the pad bundle may not IMPORT (the
//      purity gate in `server-boundary.test.ts`) — so it is read here as TEXT,
//      the same trick `_globals-css.ts` uses for the compiled stylesheet.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import type { MessageKey } from "@/lib/messages";
import type { MsgFn } from "@/lib/scoring-vocab";
import { ENGINE_ERROR_KEY, ENGINE_ERROR_REASON_KEY } from "@/lib/scoring-vocab";
import { SET_SCORE_UNREACHABLE } from "@/lib/set-score-refusal";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { interpolate } from "@/lib/i18n-runtime";
import { matchRef } from "@/lib/slot-label";
import { REFUSAL_FALLBACK, REFUSAL_KEY, refusalText } from "../refusal-copy";
import { CHROME_TERMINAL_CODES, TERMINAL_CONFLICT_CODES, isPermanentRefusal } from "../transport";
import type { RejectionInfo } from "../use-pad-pipeline";
import { HOCKEY_CLASSES } from "../v3/skins/hockey";
import { ICEHOCKEY_CLASSES } from "../v3/skins/icehockey";

const identityMsg = ((key: string) => key) as MsgFn;
const dict = en as Record<string, string>;

describe("refusalText", () => {
  it("renders nothing when nothing was refused", () => {
    expect(refusalText(null, identityMsg)).toBeNull();
  });

  it("prefers the engine's own localized copy for an engine code", () => {
    expect(refusalText({ code: "WRONG_PHASE", message: "raw engine prose" }, identityMsg)).toBe(
      "engineError.WRONG_PHASE",
    );
  });

  it("M-1: a LEVEL_RESULT_IN_BRACKET refusal reads its reason (finalize asks for a settle; a generic draw for the winner)", () => {
    expect(refusalText({ code: "LEVEL_RESULT_IN_BRACKET", message: "raw", reason: "finalize_unsettled" }, identityMsg)).toBe(
      "engineErrorReason.LEVEL_RESULT_IN_BRACKET.finalize_unsettled",
    );
    expect(refusalText({ code: "LEVEL_RESULT_IN_BRACKET", message: "raw", reason: "generic_draw" }, identityMsg)).toBe(
      "engineError.LEVEL_RESULT_IN_BRACKET",
    );
    expect(refusalText({ code: "LEVEL_RESULT_IN_BRACKET", message: "raw" }, identityMsg)).toBe("engineError.LEVEL_RESULT_IN_BRACKET");
  });

  it("D-R8: a SETTLE_NOT_APPLICABLE refusal for a withdrawn winner reads its own copy (the pad's tie-break path); any other keeps the code's", () => {
    expect(refusalText({ code: "SETTLE_NOT_APPLICABLE", message: "raw", reason: "withdrawn" }, identityMsg)).toBe(
      "engineErrorReason.SETTLE_NOT_APPLICABLE.withdrawn",
    );
    expect(refusalText({ code: "SETTLE_NOT_APPLICABLE", message: "raw" }, identityMsg)).toBe("engineError.SETTLE_NOT_APPLICABLE");
    expect(refusalText({ code: "SETTLE_NOT_APPLICABLE", message: "raw", reason: "not_bracket" }, identityMsg)).toBe(
      "engineError.SETTLE_NOT_APPLICABLE",
    );
  });

  it("refusal copy reads the not-started sentence for that reason and the generic one without it", () => {
    expect(refusalText({ code: "WRONG_PHASE", message: "raw", reason: "division_not_started" }, identityMsg)).toBe(
      "engineErrorReason.WRONG_PHASE.division_not_started",
    );
    expect(refusalText({ code: "WRONG_PHASE", message: "raw" }, identityMsg)).toBe("engineError.WRONG_PHASE");
    expect(refusalText({ code: "WRONG_PHASE", message: "raw", reason: "made_up" }, identityMsg)).toBe("engineError.WRONG_PHASE");
    // The reason is WRONG_PHASE's: another code naming it keeps that code's own copy.
    expect(refusalText({ code: "INVALID_EVENT", message: "raw", reason: "division_not_started" }, identityMsg)).toBe(
      "engineError.INVALID_EVENT",
    );
    // The sentence itself, in the shipped dictionary: ruling (a)'s words, the same for every sport (the gate is
    // sport-agnostic, so it names no toss).
    expect(dict["engineErrorReason.WRONG_PHASE.division_not_started"]).toBe(
      "This division hasn't started yet. The organiser starts it.",
    );
    expect(dict["engineErrorReason.WRONG_PHASE.division_not_started"]).not.toBe(dict["engineError.WRONG_PHASE"]);
  });

  it("gives a known wire code the pad's own words", () => {
    expect(refusalText({ code: "PAYMENT_REQUIRED", message: "Plan upgrade required: x" }, identityMsg)).toBe(
      "scorepad.refusal.planLocked",
    );
  });

  // Scorer sheets §4.5 — the pad's banner for a refusal that also ends the
  // surface: its own words, never the generic fallback (the pad shows it for
  // the moment before the chrome leaves).
  it("gives every chrome-terminal refusal its own words, not the fallback", () => {
    expect(CHROME_TERMINAL_CODES.size).toBeGreaterThan(0);
    for (const code of CHROME_TERMINAL_CODES) {
      expect(REFUSAL_KEY[code], `${code} has no copy of its own`).toBeDefined();
    }
    expect(refusalText({ code: "RESULT_CARRIED_FORWARD", message: "server prose" }, identityMsg)).toBe(
      "scorepad.refusal.carriedForward",
    );
  });

  // W2c Task 15: a terminal 409 is DROPPED from the queue (`TERMINAL_CONFLICT_CODES`), so its line is the only thing
  // that tells the scorer the tap did not land — each one reads its own words (the engine's or the pad's), never the
  // generic fallback. FIXTURE_RULES_CHANGED is the one the rules check added.
  it("gives every terminal conflict refusal (dropped, never resent) its own words, not the fallback (counted)", () => {
    let checked = 0;
    for (const code of TERMINAL_CONFLICT_CODES) {
      expect(refusalText({ code, message: "server prose" }, identityMsg), `${code} reads the fallback`).not.toBe(REFUSAL_FALLBACK);
      checked++;
    }
    expect(checked, "anti-vacuity: the terminal set was read").toBe(TERMINAL_CONFLICT_CODES.size);
    expect(checked).toBeGreaterThan(0);
    expect(refusalText({ code: "FIXTURE_RULES_CHANGED", message: "server prose" }, identityMsg)).toBe("scorepad.refusal.rulesChanged");
  });

  it("W2c Task 15 fix round 1 (M-3): the rules-changed refusal promises no follow, in every locale (counted)", () => {
    // The refusal shows on the 409 itself — before, or without, the reload (`use-pad-pipeline.ts` `reloadRules` keeps the
    // old rules when its read fails). Only the banner (`pad.rulesChanged`), rendered once the reload LANDED, may say the
    // pad follows the new format. Each locale's verb the first build used for that claim:
    const follows: readonly [string, Record<string, string>, RegExp][] = [
      ["en", en as Record<string, string>, /\bfollows?\b/i],
      ["es", es as Record<string, string>, /\bsigue\b/i],
      ["fr", fr as Record<string, string>, /\bsuit\b/i],
      ["nl", nl as Record<string, string>, /\bvolgt\b/i],
    ];
    let checked = 0;
    for (const [locale, d, claim] of follows) {
      const copy = d["scorepad.refusal.rulesChanged"];
      expect(copy, `${locale}: the refusal has copy`).toBeTruthy();
      expect(copy, `${locale}: the refusal claims the pad follows the new format`).not.toMatch(claim);
      checked++;
    }
    expect(checked, "anti-vacuity: the four shipped locales").toBe(4);
  });

  it("gives an unknown code the generic fallback rather than the server's string", () => {
    expect(refusalText({ code: "SOMETHING_NEW", message: "a brand new english sentence" }, identityMsg)).toBe(
      REFUSAL_FALLBACK,
    );
  });

  // The defect in one assertion: whatever the server says, the scorer must
  // never read it. Swept over every code this pad can be handed.
  it("never returns the server's message for ANY code, engine or wire or unknown", () => {
    // W1 (entitlements v18): was `scoring.match_timeline`, a slug the server
    // can no longer put in this field — V390 deleted the row and the same wave
    // deleted its gate. `cricket.dls` is the one feature the scoring door still
    // refuses on, so the fixture is a refusal production can actually produce.
    const prose = "Plan upgrade required: cricket.dls";
    const codes = [...Object.keys(ENGINE_ERROR_KEY), ...Object.keys(REFUSAL_KEY), "UNKNOWN", "INTERNAL", ""];
    for (const code of codes) {
      const text = refusalText({ code, message: prose }, identityMsg);
      expect(text, `code ${code} leaked the server's prose`).not.toBe(prose);
      expect(text, `code ${code} leaked a feature slug`).not.toContain("cricket.dls");
    }
  });
});

describe("NEXT_MATCH_STARTED names the match to void first, in the scorer's language", () => {
  const LOCALES = { en, es, fr, nl } as Record<string, Record<string, string>>;
  const say = (dict: Record<string, string>): MsgFn => (k, vars) => interpolate(dict[k] ?? k, vars);
  const nextMatch = { fixture_id: "fx-final", round: 2, seq: 1 };
  const english = "The next match (R2·1) has already started. Void that one first.";

  it.each(Object.keys(LOCALES))("%s: the ref is in the sentence, and it still says NOT RECORDED", (locale) => {
    const dict = LOCALES[locale]!;
    const text = refusalText({ code: "NEXT_MATCH_STARTED", message: english, nextMatch }, say(dict));
    const ref = interpolate(dict["slot.match_ref"]!, { round: 2, seq: 1 });
    expect(text).toBe(interpolate(dict["scorepad.refusal.nextMatchStartedRef"]!, { ref }));
    expect(text).toContain(ref);
    expect(text).not.toContain("{");
    if (locale !== "en") expect(text).not.toBe(english);
  });

  // Fix round 2 ruling: the SAME label the schedule board shows — a knockout
  // match by its round's code ("QF·3"), rendered in the scorer's language.
  it.each(Object.keys(LOCALES))("%s: a knockout match is named by the board's round code, in the scorer's language", (locale) => {
    const dict = LOCALES[locale]!;
    const coded = { ...nextMatch, round: 1, seq: 3, code: { key: "bracket.roundShort.quarter" as const, params: {}, ref_seq: 3 } };
    const text = refusalText({ code: "NEXT_MATCH_STARTED", message: english, nextMatch: coded }, say(dict));
    const board = matchRef(1, 3, say(dict), say(dict)("bracket.roundShort.quarter"));
    expect(text).toBe(interpolate(dict["scorepad.refusal.nextMatchStartedRef"]!, { ref: board }));
    expect(text).not.toContain(interpolate(dict["slot.match_ref"]!, { round: 1, seq: 3 }));
  });

  it("with no ref (an older server) it falls back to the plain sentence, never a hole", () => {
    const text = refusalText({ code: "NEXT_MATCH_STARTED", message: english }, say(dict));
    expect(text).toBe(dict["scorepad.refusal.nextMatchStarted"]);
    expect(text).not.toContain("{");
  });
});

describe("a double press is not a lost entry", () => {
  const say = (d: Record<string, string>) => refusalText({ code: "DOUBLE_SUBMIT", message: "" }, ((key: string) => d[key]) as MsgFn);
  it.each(Object.entries({ en, es, fr, nl } as Record<string, Record<string, string>>))("%s: it has a line of its own", (locale, d) => {
    expect(say(d)).toBeTruthy();
    expect(say(d)).not.toBe(d[REFUSAL_FALLBACK]);
    if (locale !== "en") expect(say(d)).not.toBe(say(dict));
  });
});

describe("an added goal that was there already is said, and hides no refusal", () => {
  const LOCALES = Object.entries({ en, es, fr, nl } as Record<string, Record<string, string>>);
  it.each(LOCALES)("%s: it has a line of its own, which also follows the words of another refusal", (locale, d) => {
    const say = (rejection: Parameters<typeof refusalText>[0]) => refusalText(rejection, ((key: string) => d[key]) as MsgFn);
    const there = say({ code: "RECORDED_MEANWHILE", message: "" })!;
    expect(there).toBeTruthy();
    expect([d[REFUSAL_FALLBACK], d["scorepad.rejection.doublePress"]]).not.toContain(there);
    if (locale !== "en") expect(there).not.toBe(dict["scorepad.rejection.goalThere"]);
    const missing = { code: "NOT_FOUND", message: "" };
    expect(say({ ...missing, goalThere: true })).toBe(`${say(missing)} ${there}`);
  });
});

describe("that a later entry is kept because the session has ended follows the words of what stands there, and hides none of them", () => {
  it.each(Object.entries({ en, es, fr, nl } as Record<string, Record<string, string>>))("%s", (_locale, d) => {
    const say = (rejection: Parameters<typeof refusalText>[0]) => refusalText(rejection, ((key: string) => d[key]) as MsgFn);
    const kept = d["scorepad.refusal.signedOut"];
    expect(kept).toBeTruthy();
    for (const stands of [{ code: "NOT_FOUND" }, { code: "NOT_FOUND", goalThere: true }, { code: "RECORDED_MEANWHILE" }] as const) {
      expect(say({ ...stands, message: "", signedOut: true })).toBe(`${say({ ...stands, message: "" })} ${kept}`);
    }
  });
});

describe("every refusal key has real copy in the shipped dictionary", () => {
  it("resolves to a non-empty English string, and never to the key itself", () => {
    const keys: MessageKey[] = [...Object.values(REFUSAL_KEY), REFUSAL_FALLBACK];
    expect(keys.length).toBeGreaterThan(1);
    for (const key of keys) {
      expect(dict[key], `${key} is missing from en/ui.json`).toBeTruthy();
      expect(dict[key]).not.toBe(key);
    }
  });

  it("every one of them tells the scorer the action did NOT land", () => {
    // The whole defect was a scorer believing a refused penalty was on the
    // sheet, so "not recorded" is load-bearing copy, not tone.
    for (const key of Object.values(REFUSAL_KEY)) {
      expect(dict[key]?.toLowerCase(), `${key}: "${dict[key]}"`).toContain("not recorded");
    }
    expect(dict[REFUSAL_FALLBACK]?.toLowerCase()).toContain("recorded");
  });
});

describe("the wire-code list tracks the server's own statusCode() map", () => {
  /** `case 4xx: return "CODE";` lines from the real server file. */
  function serverCodesFor(statuses: readonly number[]): string[] {
    const src = readFileSync(join(process.cwd(), "src/server/api-v1/http.ts"), "utf8");
    const found: string[] = [];
    for (const status of statuses) {
      const m = new RegExp(`case ${status}:\\s*return "([A-Z_]+)"`).exec(src);
      if (m?.[1] !== undefined) found.push(m[1]);
    }
    return found;
  }

  it("covers every permanently-refusing 4xx status the server can answer with", () => {
    // 409 renegotiates and 429 is retryable, so neither belongs here — which
    // `isPermanentRefusal` is the authority on, not this list.
    const permanent = [400, 401, 402, 403, 404].filter(isPermanentRefusal);
    expect(permanent).toEqual([400, 401, 402, 403, 404]);
    for (const code of serverCodesFor(permanent)) {
      expect(REFUSAL_KEY[code], `server code ${code} reaches the pad with no copy`).toBeDefined();
    }
  });

  // W1 (2026-09-21): this used to pin against `http.ts` ALONE, and that was
  // the whole truth while every code the pad could see came from a status.
  // It no longer is. Two producers joined it, and both are real:
  //
  //   - `scoring.ts` throws four 409s with an EXPLICIT code, bypassing
  //     `statusCode()` entirely — the terminal undo refusals;
  //   - `pipeline.ts` MINTS `QUEUE_STALLED` client-side when an event has
  //     spent its conflict-pass ceiling. No server ever sends it.
  //
  // So the guard is "minted by a real producer", not "absent from one file" —
  // widened rather than weakened: a code belonging to no producer at all still
  // fails, which is the invention this test exists to catch.
  //
  // Scorer sheets §4.5 added a third server shape: `scoring.ts` throws
  // `RESULT_CARRIED_FORWARD` by NAME, a constant `carried-forward.ts` declares
  // (the scan page asks the same module). Both halves are required — the
  // declaration AND the throw passing it as the code — so a constant nothing
  // throws still counts as invented.
  it("does not invent codes: every entry is minted by a real producer", () => {
    const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
    const http = read("src/server/api-v1/http.ts");
    const scoring = read("src/server/usecases/scoring.ts");
    const carried = read("src/server/usecases/carried-forward.ts");
    const pipeline = read("src/components/v2/scorepad/pipeline.ts");
    // fed-seats.ts throws under the shared constant from the import-free
    // `lib/next-match-started.ts`, so the literal lives there.
    const nextMatch = read("src/lib/next-match-started.ts");
    const fedSeats = read("src/server/engine-db/fed-seats.ts");
    // W2c Task 15: the append path throws FIXTURE_RULES_CHANGED itself, under its rule-errors status (the code is also
    // NAMED in scoring.ts's replay lookup, which is not a throw: this branch is asked first so it is credited right).
    const appendEvent = read("src/server/engine-db/append-event.ts");
    // W5 T8b review I1: scoring's void path runs withdrawal.ts's disqualification guard, which throws under its own constant.
    const withdrawal = read("src/server/usecases/withdrawal.ts");
    // App PR B Task 7 (X-DE-12): the double-elimination family's two reset refusals are table rows (`lib/double-elim-refusals.ts`) thrown by name at their
    // two sites - the owed-reset guard (reset-row.ts, run by the append funnel) and the started-reset refusal (fed-seats.ts).
    const deTable = read("src/lib/double-elim-refusals.ts");
    const resetRow = read("src/server/engine-db/competition/reset-row.ts");
    // W7a app PR B fix round 4 (item 7): the append path's refusal of a tap made for other players.
    const players = read("src/lib/players-changed.ts");

    for (const code of Object.keys(REFUSAL_KEY)) {
      const producer = http.includes(`return "${code}"`)
        ? "http.ts statusCode()"
        : new RegExp(`RULE_ERROR_STATUS\\.${code},`).test(appendEvent) && appendEvent.includes(`"${code}",`)
          ? "append-event.ts rules-version refusal"
        : scoring.includes(`"${code}"`)
          ? "scoring.ts explicit refusal"
          : carried.includes(`export const ${code} = "${code}"`) && new RegExp(`HttpError\\([^)]*, ${code}\\)`).test(scoring)
            ? "scoring.ts refusal by a carried-forward.ts constant"
            : pipeline.includes(`code: "${code}"`)
              ? "pipeline.ts (client-minted)"
              : nextMatch.includes(`NEXT_MATCH_STARTED_CODE = "${code}"`) && fedSeats.includes("NEXT_MATCH_STARTED_CODE,")
                ? "fed-seats.ts next-match refusal"
                : withdrawal.includes(`export const ${code} = "${code}"`) &&
                    new RegExp(`new HttpError\\(409, [^;]*${code}\\)`).test(withdrawal) &&
                    scoring.includes("assertDisqualificationUndoable(")
                  ? "withdrawal.ts disqualification-undo refusal, run by scoring's void path"
                  : new RegExp(`^  ${code}: \\{`, "m").test(deTable) && (resetRow.includes(`doubleElimRefusal("${code}"`) || fedSeats.includes(`doubleElimRefusal("${code}"`))
                    ? "double-elim-refusals.ts row thrown by name (reset-row.ts / fed-seats.ts)"
                    : players.includes(`export const ${code} = "${code}"`) && new RegExp(`new HttpError\\(409, [^;]*, ${code}\\)`).test(appendEvent)
                      ? "append-event.ts refusal by a players-changed.ts constant"
                      : appendEvent.includes(`knockoutRefusal("${code}"`)
                        ? "append-event.ts knockout refusal"
                        : null;
      expect(producer, `${code} is minted by nothing: no status map, no usecase throw, no client path`).not.toBeNull();
    }
  });
});

// Scoring-defects fix round 1, I-2. ALREADY_DECIDED tells the scorer how to score again, and the control is not the same
// on every surface: the organiser's console has "⟲ Void last entry", a device link has only "⟲ Void my last entry" (its own
// entries) and an organiser to ask, a quick match's guest has the same control and nobody to ask. Each surface's sentence is
// read through the REAL refusalText, with the dictionary's own labels filled in at render time.
describe("refusalText — ALREADY_DECIDED names the control of the surface it is read on", () => {
  const DICTS = { en, es, fr, nl } as Record<string, Record<string, string>>;
  const say = (d: Record<string, string>): MsgFn => (k, vars) => interpolate(d[k] ?? k, vars);
  const ORGANISER: Record<string, RegExp> = { en: /organiser/i, es: /organizador/i, fr: /organisateur/i, nl: /organisator/i };
  const rejection = { code: "ALREADY_DECIDED", message: "raw engine prose" };

  it("each surface reads its own control and the three sentences are three different sentences, in every locale", () => {
    let checked = 0;
    for (const [loc, d] of Object.entries(DICTS)) {
      const m = say(d);
      const consoleLine = refusalText(rejection, m, "console")!;
      const deviceLine = refusalText(rejection, m, "device")!;
      const guestLine = refusalText(rejection, m, "quickMatch")!;
      const consoleControl = d["score.voidLast"]!; // carries its own glyph
      const ownControl = `⟲ ${d["device.undoMine"]}`; // the device pad draws the glyph beside the label
      expect(consoleLine, `${loc} console`).toContain(consoleControl);
      expect(consoleLine, `${loc} console is not told to use a control it does not have`).not.toContain(d["device.undoMine"]);
      expect(deviceLine, `${loc} device`).toContain(ownControl);
      expect(guestLine, `${loc} guest`).toContain(ownControl);
      expect(deviceLine, `${loc} a device link has an organiser to ask`).toMatch(ORGANISER[loc]!);
      expect(guestLine, `${loc} a quick match's guest has nobody to ask`).not.toMatch(ORGANISER[loc]!);
      expect(deviceLine, `${loc} device never sends the scorer to a console it does not have`).not.toContain(consoleControl);
      for (const line of [consoleLine, deviceLine, guestLine]) expect(line, `${loc}: nothing left to fill`).not.toMatch(/[{}]/);
      expect(new Set([consoleLine, deviceLine, guestLine]).size, `${loc} three surfaces, three sentences`).toBe(3);
      checked += 1;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });

  it("no surface's sentence is the default's: the surface argument is read, not ignored", () => {
    const m = say(en as Record<string, string>);
    expect(refusalText(rejection, m)).toBe(refusalText(rejection, m, "console"));
    expect(refusalText(rejection, m, "device")).not.toBe(refusalText(rejection, m));
    expect(refusalText(rejection, m, "quickMatch")).not.toBe(refusalText(rejection, m, "device"));
  });

  it("the control's name is filled from its dictionary key at render time: rename the label and the sentence follows", () => {
    const renamed = { ...(en as Record<string, string>), "score.voidLast": "⟲ Take back", "device.undoMine": "Take mine back" };
    const m = say(renamed);
    expect(refusalText(rejection, m, "console")).toContain("⟲ Take back");
    expect(refusalText(rejection, m, "device")).toContain("⟲ Take mine back");
    expect(refusalText(rejection, m, "quickMatch")).toContain("⟲ Take mine back");
  });

  it("every other refusal reads the same on every surface (the surface only matters to the one code that names a control)", () => {
    const m = say(en as Record<string, string>);
    let checked = 0;
    for (const code of ["WRONG_PHASE", "QUEUE_STALLED", "FORBIDDEN", "NOT_A_CODE"]) {
      const r = { code, message: "raw" };
      expect(refusalText(r, m, "device"), code).toBe(refusalText(r, m, "console"));
      expect(refusalText(r, m, "quickMatch"), code).toBe(refusalText(r, m, "console"));
      checked += 1;
    }
    expect(checked).toBe(4);
  });
});

// A refusal can come when the scorer is an entry further, and more than one entry can be refused before he looks: each is named.
describe("the entries that were lost are named", () => {
  const LOCALES = Object.entries({ en, es, fr, nl } as Record<string, Record<string, string>>);
  const say = (said: Record<string, string>) => ((key: string, vars?: Record<string, string | number>) => interpolate(said[key] ?? `NO WORDS FOR ${key}`, vars)) as MsgFn;
  const TOO_EARLY = { code: "NON_MONOTONIC_TIME", message: "raw" };
  const lostOne = (type: string, payload: object) => ({ lost: [{ type, payload }], earlier: true as const });
  const GOAL = { type: "football.goal", payload: { by: "H" } };
  const GREEN = { type: "hockey.suspension.start", payload: { by: "H", class: "green" } };
  const STROKE = { type: "hockey.set_piece", payload: { by: "H", kind: "stroke" } };
  const SHOT = { type: "hockey.shot", payload: { by: "H" } };

  // The pad's own word: what is on its key, or on the row that was picked for it.
  const LEVELS = Object.keys(en).flatMap((key) => /^sanction\.(\w+)$/.exec(key)?.[1] ?? []);
  const NAMES: [type: string, payload: object, word: string][] = [
    ["football.goal", { by: "H" }, "event.football.goal"],
    ["football.goal", { by: "H", ownGoal: true }, "eventCopy.ownGoal"],
    ...["yellow", "red", "second_yellow"].map((color): [string, object, string] => ["football.card", { by: "H", color }, `cardColor.${color}`]),
    ["football.sinbin.start", { by: "H" }, "pad.football.action.sinbinStart"],
    ["football.sinbin.end", { by: "H" }, "pad.football.action.sinbinEnd"],
    ...Object.keys(HOCKEY_CLASSES).map((card): [string, object, string] => ["hockey.suspension.start", { by: "H", class: card }, `pad.hockey.class.${card}`]),
    ["hockey.suspension.start", { by: "H", class: "one of this organiser's own" }, "pad.hockey.action.suspensionStart"],
    ["hockey.suspension.end", { by: "H", class: "green" }, "pad.hockey.ribbon.suspension.end"],
    ...Object.keys(ICEHOCKEY_CLASSES).map((penalty): [string, object, string] => ["icehockey.suspension.start", { by: "H", class: penalty }, "pad.icehockey.action.suspensionStart"]),
    ["icehockey.suspension.end", { by: "H", class: "minor" }, "pad.icehockey.ribbon.suspension.end"],
    ...["badminton", "tabletennis", "tennis", "volleyball"].flatMap((sport) => LEVELS.map((level): [string, object, string] => [`${sport}.sanction`, { by: "H", level }, `sanction.${level}`])),
    ["hockey.set_piece", { by: "H", kind: "pc" }, "pad.hockey.setPiece.pc"],
    ["hockey.set_piece", { by: "H", kind: "stroke" }, "pad.hockey.setPiece.stroke"],
    ["hockey.set_piece", { by: "H", kind: "a new one" }, "event.hockey.set_piece"],
    ["icehockey.set_piece", { by: "H", kind: "ps" }, "pad.icehockey.setPiece.ps"],
    ["tennis.set_summary", { home: 6, away: 4 }, "pad.tennis.action.setScore"],
  ];

  it("the names cover every card, penalty and set piece that a sport declares", () => {
    const declared = builtinModules.flatMap((sport) => Object.keys(sport.eventSchemas ?? {})).filter((type) => /card|sanction|suspension|sinbin|set_piece/.test(type));
    expect(declared.length).toBeGreaterThan(9);
    expect(declared.filter((type) => !NAMES.some(([named]) => named === type))).toEqual([]);
  });

  it.each(LOCALES)("%s: an EARLIER entry is called what the pad calls it, before the reason", (_locale, said) => {
    const m = say(said);
    const why = said["engineError.NON_MONOTONIC_TIME"]!;
    expect(refusalText({ ...TOO_EARLY, lost: [GOAL] }, m), "the last thing he did needs no name").toBe(why);
    for (const [type, payload, word] of NAMES) {
      expect(said[word], word).toBeTruthy();
      expect(refusalText({ ...TOO_EARLY, ...lostOne(type, payload) }, m)).toBe(interpolate(said["scorepad.rejection.earlier"]!, { entry: said[word]!, why }));
    }
  });

  it.each(LOCALES)('%s: a reason that begins with "Not recorded" does not say it again, and no other reason changes', (_locale, said) => {
    const m = say(said);
    const lead = said["scorepad.rejection.lead"]!;
    const nextMatch = { fixture_id: "fx", round: 2, seq: 1 };
    const refusals: RejectionInfo[] = [
      ...[...Object.keys(REFUSAL_KEY), ...Object.keys(ENGINE_ERROR_KEY), "NOT_A_CODE"].map((code) => ({ code, message: "raw" })),
      ...Object.entries(ENGINE_ERROR_REASON_KEY).flatMap(([code, reasons]) => Object.keys(reasons!).map((reason) => ({ code, message: "raw", reason }))),
      { code: "NEXT_MATCH_STARTED", message: "raw", nextMatch },
      ...[21, null].map((cap) => ({ code: "INVALID_EVENT", message: "raw", reason: SET_SCORE_UNREACHABLE, setRule: { target: 15, winBy: 2, cap } })),
    ];
    const seen = { twice: new Set<string>(), once: new Set<string>() };
    for (const rejection of refusals) {
      const why = refusalText(rejection, m)!;
      expect(why, "every reason has words").not.toContain("NO WORDS FOR");
      const cut = why.startsWith(lead);
      seen[cut ? "twice" : "once"].add(why);
      const rest = cut ? why.slice(lead.length + 1) : why;
      expect(refusalText({ ...rejection, ...lostOne("football.goal", { by: "H" }) }, m)).toBe(
        interpolate(said["scorepad.rejection.earlier"]!, { entry: said["event.football.goal"]!, why: rest[0]!.toUpperCase() + rest.slice(1) }),
      );
    }
    const withLead = Object.keys(en).filter((key) => /^scorepad\.refusal\./.test(key) && dict[key]!.startsWith("Not recorded"));
    expect([seen.twice.size, seen.once.size > 30], "all of those reasons, and the others").toEqual([withLead.length, true]);
  });

  it("two and more: how many, which, and the last reason", () => {
    const m = say(dict);
    const lost = (...entries: { type: string; payload: object }[]) => refusalText({ code: "VALIDATION", message: "raw", lost: entries, earlier: true }, m);
    expect(lost(GOAL, GREEN)).toBe("2 earlier entries were not recorded (Goal, Green card). That action isn't valid here.");
    expect(lost(GOAL, GREEN, GOAL, GOAL), "the same more than once").toBe("4 earlier entries were not recorded (Goal ×3, Green card). That action isn't valid here.");
    expect(lost(GOAL, GREEN, STROKE, SHOT, SHOT), "many").toBe("5 earlier entries were not recorded (Goal, Green card, Penalty stroke, …). That action isn't valid here.");
    expect(refusalText({ ...TOO_EARLY, lost: [GOAL, GOAL] }, m), "the last one is the last thing he did").toBe(
      "2 entries were not recorded (Goal ×2). That time is earlier than the last entry. Check the clock and try again.",
    );
    expect(refusalText({ ...TOO_EARLY, lost: [GOAL, GOAL], goalThere: true }, m)).toBe(
      "2 entries were not recorded (Goal ×2). That time is earlier than the last entry. Check the clock and try again. The goal was already recorded.",
    );
  });

  const change = (entry: { type: string; payload: object }) => ({ ...entry, change: true as const });

  it.each(LOCALES)("%s: a change that is refused is called a change, alone too, and nothing says that the entry is missing", (_locale, said) => {
    const m = say(said);
    const why = said["engineError.NON_MONOTONIC_TIME"]!;
    const entry = said["event.football.goal"]!;
    for (const earlier of [undefined, true] as const) {
      const one = refusalText({ ...TOO_EARLY, lost: [change(GOAL)], ...(earlier && { earlier }) }, m)!;
      expect(one).toBe(interpolate(said["scorepad.rejection.change"]!, { entry, why }));
      const two = refusalText({ ...TOO_EARLY, lost: [change(GOAL), change(GOAL), change(GREEN)], ...(earlier && { earlier }) }, m)!;
      expect(two).toBe(interpolate(said["scorepad.rejection.changeMany"]!, { count: 3, entries: `${entry} ×2, ${said["pad.hockey.class.green"]}`, why }));
      // No word of the sentences about a lost entry: each of them says "not recorded" in its own way.
      const lostWords = ["earlier", "earlierMany", "many", "one"].map((key) => said[`scorepad.rejection.${key}`]!.replace("{count} ", "").split(" (")[0]!);
      for (const text of [one, two]) for (const words of [...lostWords, said["scorepad.rejection.lead"]!]) expect(text).not.toContain(words);
    }
    // Whatever the reason. One that begins with "Not recorded" does not say so here either.
    let checked = 0;
    for (const code of [...Object.keys(REFUSAL_KEY), ...Object.keys(ENGINE_ERROR_KEY)]) {
      const text = refusalText({ code, message: "raw", lost: [change(GOAL)] }, m)!;
      expect(text.startsWith(interpolate(said["scorepad.rejection.change"]!, { entry, why: "" }).trim()), code).toBe(true);
      expect(text, code).not.toContain(said["scorepad.rejection.lead"]!);
      // Behind a change, "this entry could not be saved" is the goal.
      if (code === "QUEUE_STALLED") expect(text).not.toMatch(/this entry|esta entrada|cette (entrée|saisie)|deze invoer/i);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(40);
  });

  // Told to "retake it", he reads the goal, which stands, and it is there twice.
  it.each(LOCALES)("%s: a reason that asks him to do it over tells him to try again, and not to make the entry again", (locale, said) => {
    const again = { en: /try again\.$/, es: /vuelve a intentarlo\.$/, fr: /(réessayez|recommencez)\.$/, nl: /probeer het (opnieuw|nog eens)\.$/ }[locale];
    expect(again, "a locale without its words").toBeDefined();
    for (const code of ["FIXTURE_RULES_CHANGED", "QUEUE_STALLED"]) {
      expect(refusalText({ code, message: "raw", lost: [change(GOAL)] }, say(said)), code).toMatch(again!);
    }
  });

  it("a change beside entries that were lost: each is called what it is, and the reason stands behind the last", () => {
    const m = say(dict);
    const why = "That time is earlier than the last entry. Check the clock and try again.";
    const text = (lost: RejectionInfo["lost"], earlier?: true) => refusalText({ ...TOO_EARLY, lost, ...(earlier && { earlier }) }, m);
    expect(text([change(GOAL), GREEN]), "the lost one is the last thing he did").toBe(`A change to an entry was refused (Goal). An entry was not recorded (Green card). ${why}`);
    expect(text([change(GOAL), GREEN], true)).toBe(`A change to an entry was refused (Goal). An earlier entry was not recorded (Green card). ${why}`);
    expect(text([change(GOAL), GREEN, STROKE])).toBe(`A change to an entry was refused (Goal). 2 entries were not recorded (Green card, Penalty stroke). ${why}`);
    for (const earlier of [undefined, true] as const) {
      expect(text([GREEN, change(GOAL)], earlier), "it stands before the change").toBe(`An earlier entry was not recorded (Green card). A change to an entry was refused (Goal). ${why}`);
      expect(text([GREEN, STROKE, change(GOAL), change(GOAL)], earlier)).toBe(`2 earlier entries were not recorded (Green card, Penalty stroke). 2 changes to entries were refused (Goal ×2). ${why}`);
    }
    expect(refusalText({ ...TOO_EARLY, lost: [change(GOAL)], goalThere: true }, m)).toBe(`A change to an entry was refused (Goal). ${why} The goal was already recorded.`);
  });

  it.each(LOCALES)("%s: and in its own words", (locale, said) => {
    const texts = [true, undefined].map((earlier) => refusalText({ ...TOO_EARLY, lost: [GOAL, GREEN], ...(earlier && { earlier }) }, say(said))!);
    expect(new Set(texts).size).toBe(2);
    for (const text of texts) {
      expect(text).toMatch(/^2 /);
      expect(text).toContain(`(${said["event.football.goal"]}, ${said["pad.hockey.class.green"]}). ${said["engineError.NON_MONOTONIC_TIME"]}`);
      if (locale !== "en") expect(text).not.toContain("recorded");
    }
  });
});
