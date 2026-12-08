// W7a app PR A Task 10 (RB7-R4; pre-flight F5): every americano/mexicano refusal reaches the organiser in their own language, off its code -
// never the server's English sentence. The expected KEY for each code is typed here by hand (the copy the screen must say), and each
// locale's sentence is read from that locale's own `ui.json`, so a code mapped to the wrong key, or a key missing from a locale, is red.
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { lookup, t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { AMERICANO_ERROR_CODES, americanoErrorMessage, americanoErrorText, type AmericanoErrorCode } from "@/lib/americano-error";

const DICTS: Record<Locale, Dict> = { en, es, fr, nl } as Record<Locale, Dict>;
const SERVER = "SERVER ENGLISH SENTENCE that must never reach the organiser";
const msgIn = (locale: Locale) => (key: MessageKey, vars?: Record<string, string | number>) => t(DICTS[locale], key, vars);

/** One refusal as it arrives off the wire, and the dictionary key (and facts) the organiser must read for it. */
interface Case {
  readonly code: string;
  readonly extra: Record<string, unknown>;
  readonly key: string;
  readonly vars?: Record<string, string | number>;
}

/** Each listed code, with the facts its server door sends (typed from the doors, not from this module). */
const CODED: Readonly<Record<AmericanoErrorCode, Case>> = {
  MEXICANO_ROUND_OPEN: { code: "MEXICANO_ROUND_OPEN", extra: { round: 3, courts: [2] }, key: "americano.err.MEXICANO_ROUND_OPEN.one", vars: { round: 3, courts: "2" } },
  // T15 fix wave (m2): the door while a withdrawal cascade runs (stages/generators.ts americanoGen).
  MEXICANO_WITHDRAWAL_RUNNING: { code: "MEXICANO_WITHDRAWAL_RUNNING", extra: { division_id: "d", stage_id: "s" }, key: "americano.err.MEXICANO_WITHDRAWAL_RUNNING" },
  STAGE_NOT_MEXICANO: { code: "STAGE_NOT_MEXICANO", extra: { stage_id: "s", kind: "americano" }, key: "americano.err.STAGE_NOT_MEXICANO" },
  AMERICANO_ADHOC_REFUSED: { code: "AMERICANO_ADHOC_REFUSED", extra: { mode: "mexicano" }, key: "americano.err.AMERICANO_ADHOC_REFUSED.mexicano" },
  AMERICANO_SETTINGS_LOCKED: { code: "AMERICANO_SETTINGS_LOCKED", extra: { stageId: "s" }, key: "americano.err.AMERICANO_SETTINGS_LOCKED" },
  // App PR B Task 10 (RB7-A6, E8): the round count's two refusals.
  AMERICANO_ROUNDS_DRAWN: { code: "AMERICANO_ROUNDS_DRAWN", extra: { stageId: "s", rounds: 7 }, key: "americano.err.AMERICANO_ROUNDS_DRAWN" },
  MEXICANO_NO_ROUND_COUNT: { code: "MEXICANO_NO_ROUND_COUNT", extra: { stageId: "s" }, key: "americano.err.MEXICANO_NO_ROUND_COUNT" },
  // Fix round 1 (I-3): the courts, once anything is drawn.
  AMERICANO_COURTS_DRAWN: { code: "AMERICANO_COURTS_DRAWN", extra: { stageId: "s", courtCount: 2 }, key: "americano.err.AMERICANO_COURTS_DRAWN" },
  // Fix round 2: more courts than a session fills (N2), and a late add the started session cannot seat (m5).
  AMERICANO_COURTS_INVALID: { code: "AMERICANO_COURTS_INVALID", extra: { field: "config.courtCount" }, key: "americano.err.AMERICANO_COURTS_INVALID" },
  AMERICANO_LATE_ENTRY_NEEDS_PERSON: { code: "AMERICANO_LATE_ENTRY_NEEDS_PERSON", extra: { entrant_id: "e" }, key: "americano.err.AMERICANO_LATE_ENTRY_NEEDS_PERSON" },
  // T15 fix round 2: an edit that would make a started session's entry another player.
  AMERICANO_SESSION_PAIR: { code: "AMERICANO_SESSION_PAIR", extra: { entrant_id: "e" }, key: "americano.err.AMERICANO_SESSION_PAIR" },
  AMERICANO_ROSTER_LOCKED: { code: "AMERICANO_ROSTER_LOCKED", extra: { entrant_id: "e" }, key: "americano.err.AMERICANO_ROSTER_LOCKED" },
  STAGE_NOT_AMERICANO: { code: "STAGE_NOT_AMERICANO", extra: { stageId: "s", kind: "league" }, key: "americano.err.STAGE_NOT_AMERICANO" },
  // App PR B Task 9 (RB7-T1, R24 pick 3): timed rounds with no round length; the door sends the range (Other: 5-120).
  AMERICANO_ROUND_MINUTES_REQUIRED: { code: "AMERICANO_ROUND_MINUTES_REQUIRED", extra: { min: 5, max: 120 }, key: "americano.err.AMERICANO_ROUND_MINUTES_REQUIRED", vars: { min: 5, max: 120 } },
  NO_SHOW_NOT_AMERICANO: { code: "NO_SHOW_NOT_AMERICANO", extra: { fixtureId: "f", kind: "league" }, key: "americano.err.NO_SHOW_NOT_AMERICANO" },
  NO_SHOW_ALREADY_SETTLED: { code: "NO_SHOW_ALREADY_SETTLED", extra: { fixtureId: "f", status: "decided" }, key: "americano.err.NO_SHOW_ALREADY_SETTLED" },
  NO_SHOW_PERSON_NOT_SEATED: { code: "NO_SHOW_PERSON_NOT_SEATED", extra: { fixtureId: "f", notSeated: ["p"] }, key: "americano.err.NO_SHOW_PERSON_NOT_SEATED" },
  NO_SHOW_WITHDRAWAL_RUNNING: { code: "NO_SHOW_WITHDRAWAL_RUNNING", extra: { divisionId: "d" }, key: "americano.err.NO_SHOW_WITHDRAWAL_RUNNING" },
  // F5: Task 3's keys, never a second set.
  PAIR_FORMAT_NEEDS_INDIVIDUALS: { code: "PAIR_FORMAT_NEEDS_INDIVIDUALS", extra: { takes: "teams" }, key: "divset.err.pairFormatNeedsIndividuals.teams" },
  PAIR_FORMAT_NEEDS_SCORE: { code: "PAIR_FORMAT_NEEDS_SCORE", extra: {}, key: "divset.err.pairFormatNeedsScore" },
  CHESS_INDIVIDUAL_ONLY: { code: "CHESS_INDIVIDUAL_ONLY", extra: {}, key: "divset.err.chessIndividualOnly" },
  AMERICANO_TEAM_ENTRANT: { code: "AMERICANO_TEAM_ENTRANT", extra: { entrant_ids: ["e"] }, key: "americano.err.AMERICANO_TEAM_ENTRANT" },
  MERGE_SEATED_TOGETHER: { code: "MERGE_SEATED_TOGETHER", extra: { stage_id: "s", round: 2 }, key: "americano.err.MERGE_SEATED_TOGETHER.named", vars: { round: 2 } },
  // App PR B Task 2 (engine 12.0.0): the draw's own refusals (lib/americano-engine-refusal.ts) and a Time not offered (lib/time-called-policy.ts).
  AMERICANO_FIELD_CAP: { code: "AMERICANO_FIELD_CAP", extra: { players: 33, max: 32 }, key: "americano.err.AMERICANO_FIELD_CAP", vars: { max: 32 } },
  AMERICANO_NEEDS_COURT: { code: "AMERICANO_NEEDS_COURT", extra: {}, key: "americano.err.AMERICANO_NEEDS_COURT" },
  AMERICANO_ROUNDS_INVALID: { code: "AMERICANO_ROUNDS_INVALID", extra: { min: 1, max: 60 }, key: "americano.err.AMERICANO_ROUNDS_INVALID", vars: { min: 1, max: 60 } },
  TIME_CALLED_NOT_OFFERED: { code: "TIME_CALLED_NOT_OFFERED", extra: { fixtureId: "f", reason: "game_out" }, key: "americano.err.TIME_CALLED_NOT_OFFERED.game_out" },
  // App PR B Task 4 (RB7-S3): the engine's points table has no entry for the sport.
  PAIR_FORMAT_NO_POINTS_UNIT: { code: "PAIR_FORMAT_NO_POINTS_UNIT", extra: {}, key: "divset.err.pairFormatNoPointsUnit" },
};

/** The other shapes each sentence takes: the STAGE_NOT_READY reasons, the facts the copy branches on, and a payload with nothing to name. */
const SHAPES: readonly Case[] = [
  // Fix round 3 (N-7): at a mexicano's next round the session is running, so the sentence says to withdraw; with no count it is the plain cap.
  { code: "AMERICANO_FIELD_CAP", extra: { players: 33, max: 32, round: 2 }, key: "americano.err.AMERICANO_FIELD_CAP.nextRound", vars: { players: 33, max: 32 } },
  { code: "AMERICANO_FIELD_CAP", extra: { players: null, max: 32, round: 2 }, key: "americano.err.AMERICANO_FIELD_CAP", vars: { max: 32 } },
  { code: "STAGE_NOT_READY", extra: { reason: "americano_too_few_players", players: 3 }, key: "americano.err.tooFewPlayers", vars: { players: 3 } },
  { code: "STAGE_NOT_READY", extra: { reason: "americano_too_few_players", players: 0 }, key: "americano.err.noPlayers" },
  { code: "STAGE_NOT_READY", extra: { reason: "americano_too_few_players" }, key: "americano.err.tooFewPlayersUnnamed" },
  { code: "STAGE_NOT_READY", extra: { reason: "americano_no_courts" }, key: "americano.err.noCourts" },
  // Fix round 1 (m1): the door pressed before round 1 is drawn.
  { code: "STAGE_NOT_READY", extra: { stage_id: "s", reason: "mexicano_not_drawn" }, key: "americano.err.notDrawn" },
  // T15 F1 (review I1): an unreadable court refuses the stored table, Finish and the mexicano draw (lib/americano-door.ts sends the round).
  { code: "STAGE_NOT_READY", extra: { stage_id: "s", reason: "americano_court_unreadable", fixture_id: "f", round: 3 }, key: "americano.err.courtUnreadable", vars: { round: 3 } },
  { code: "STAGE_NOT_READY", extra: { reason: "americano_court_unreadable" }, key: "americano.err.courtUnreadableUnnamed" },
  // Fix round 1 (m5): an open court with no number - the refusal leaves the courts out.
  { code: "MEXICANO_ROUND_OPEN", extra: { stage_id: "s", round: 2 }, key: "americano.err.MEXICANO_ROUND_OPEN.unnamed" },
  { code: "MEXICANO_ROUND_OPEN", extra: { round: 4, courts: [1, 3] }, key: "americano.err.MEXICANO_ROUND_OPEN.many", vars: { round: 4, courts: "1, 3" } },
  { code: "MEXICANO_ROUND_OPEN", extra: { round: 4, courts: ["2"] }, key: "americano.err.MEXICANO_ROUND_OPEN.unnamed" },
  { code: "MEXICANO_ROUND_OPEN", extra: {}, key: "americano.err.MEXICANO_ROUND_OPEN.unnamed" },
  { code: "AMERICANO_ADHOC_REFUSED", extra: { mode: "americano" }, key: "americano.err.AMERICANO_ADHOC_REFUSED.americano" },
  { code: "MERGE_SEATED_TOGETHER", extra: {}, key: "americano.err.MERGE_SEATED_TOGETHER.unnamed" },
  { code: "PAIR_FORMAT_NEEDS_INDIVIDUALS", extra: { takes: "pairs" }, key: "divset.err.pairFormatNeedsIndividuals.pairs" },
  // App PR B Task 2: a Time refused with a reason the reader does not know names nothing it cannot say.
  { code: "TIME_CALLED_NOT_OFFERED", extra: { fixtureId: "f", reason: "a_future_reason" }, key: "americano.err.TIME_CALLED_NOT_OFFERED.unnamed" },
  // App PR B Task 9: a minutes refusal whose payload names no range still says R24 pick 3's 5-120 (typed from the pick).
  { code: "AMERICANO_ROUNDS_INVALID", extra: {}, key: "americano.err.AMERICANO_ROUNDS_INVALID", vars: { min: 1, max: 60 } },
  { code: "AMERICANO_ROUND_MINUTES_REQUIRED", extra: {}, key: "americano.err.AMERICANO_ROUND_MINUTES_REQUIRED", vars: { min: 5, max: 120 } },
];

/** A refusal as the client holds it (`ApiV1Error`'s shape: an Error carrying `code` and `extra`). */
const wire = (c: Case): Error => Object.assign(new Error(SERVER), { code: c.code, extra: c.extra });

describe("RB7-R4 americanoErrorMessage localises every code in four locales and never echoes the server's English", () => {
  it("RB7-R4 americanoErrorMessage localises every code in four locales and never echoes the server's English", () => {
    const listed = Object.keys(CODED).sort();
    expect([...AMERICANO_ERROR_CODES].sort(), "the table covers exactly the listed codes").toEqual(listed);
    let checked = 0;
    for (const c of [...Object.values(CODED), ...SHAPES]) {
      const en = americanoErrorMessage(wire(c), msgIn("en"), "divset.failed");
      for (const locale of LOCALES) {
        const at = `${c.code} ${JSON.stringify(c.extra)} in ${locale}`;
        expect(typeof lookup(DICTS[locale], c.key), `${at}: ${c.key} is missing from ${locale}/ui.json`).toBe("string");
        const out = americanoErrorMessage(wire(c), msgIn(locale), "divset.failed");
        expect(out, at).toBe(t(DICTS[locale], c.key, c.vars));
        expect(out, `${at}: echoed the server`).not.toContain(SERVER);
        expect(out, `${at}: a placeholder left unfilled`).not.toMatch(/\{\w+\}/);
        expect(out, `${at}: the fallback, not the refusal`).not.toBe(t(DICTS[locale], "divset.failed"));
        if (locale !== "en") expect(out, `${at}: untranslated (the English sentence)`).not.toBe(en);
        checked++;
      }
    }
    // 21 codes (T15 m2 adds MEXICANO_WITHDRAWAL_RUNNING; app PR B Task 2 the draw's three and TIME_CALLED_NOT_OFFERED; Task 4
    // PAIR_FORMAT_NO_POINTS_UNIT; Task 9 swaps AMERICANO_TIMED_NOT_YET for AMERICANO_ROUND_MINUTES_REQUIRED; Task 10 the round count's
    // AMERICANO_ROUNDS_DRAWN and MEXICANO_NO_ROUND_COUNT; fix round 1 AMERICANO_COURTS_DRAWN; fix round 2 AMERICANO_COURTS_INVALID and
    // AMERICANO_LATE_ENTRY_NEEDS_PERSON; T15 fix round 2 AMERICANO_ROSTER_LOCKED; fix round 3 AMERICANO_SESSION_PAIR) = 28 codes + 19 shapes (Task 9 +1; T15 F1 +2, the unreadable court named and unnamed; T15 F9 +1; fix round 3 +2, the cap at the next round), × 4 locales.
    expect(checked).toBe((AMERICANO_ERROR_CODES.length + SHAPES.length) * LOCALES.length);
    expect(checked).toBe(188);
  });

  it("RB7-R4 a fact the copy names changes the sentence (the courts, the round, the player count)", () => {
    const m = msgIn("nl");
    const open = (courts: number[]) => americanoErrorText(wire({ code: "MEXICANO_ROUND_OPEN", extra: { round: 2, courts }, key: "" }), m)!;
    expect(open([2])).toContain("2");
    expect(open([1, 2])).toContain("1, 2");
    const players = (n: number) => americanoErrorText(wire({ code: "STAGE_NOT_READY", extra: { reason: "americano_too_few_players", players: n }, key: "" }), m)!;
    expect(players(3)).toContain("3");
    expect(players(2)).not.toBe(players(3));
  });

  it("RB7-R4 another code, or another STAGE_NOT_READY reason, is not this module's: null, and the caller's fallback", () => {
    let checked = 0;
    for (const c of [
      { code: "SWISS_ADHOC_REFUSED", extra: {} },
      { code: "STAGE_NOT_READY", extra: { reason: "group_too_few_entrants" } },
      { code: "STAGE_NOT_READY", extra: {} },
      { code: undefined, extra: {} },
    ]) {
      const err = Object.assign(new Error(SERVER), c);
      expect(americanoErrorText(err, msgIn("fr")), JSON.stringify(c)).toBeNull();
      expect(americanoErrorMessage(err, msgIn("fr"), "divset.failed")).toBe(t(DICTS.fr, "divset.failed"));
      checked++;
    }
    expect(americanoErrorText(null, msgIn("en"))).toBeNull();
    expect(americanoErrorText("MEXICANO_ROUND_OPEN", msgIn("en"))).toBeNull();
    expect(checked).toBe(4);
  });
});

// R4 at each SCREEN that raises a code (task dispatch: "each must reach the organiser as a localised sentence on the screen that triggers
// it"): the screen's own error reader, driven with the wire error the client holds (`ApiV1Error`), in four locales.
describe("RB7-R4 each screen's reader says its americano refusal in the reader's language", () => {
  it("RB7-R4 the stage card, the settings forms, the rules editor, the merge dialog and the pad each localise their codes", async () => {
    const { ApiV1Error } = await import("@/lib/client-v1");
    const { classifyActError } = await import("@/components/v2/stages-panel");
    const { mergeErrorText } = await import("@/components/v2/duplicates-panel");
    const { settingsSaveErrorText, rulesWriteErrorText } = await import("@/lib/config-issue-copy");
    const { scoringErrorText } = await import("@/lib/scoring-vocab");
    const { PAIR_ROUND_SHARE_REFUSED } = await import("@/lib/americano-error");
    const api = (code: string, extra: Record<string, unknown>, status = 422) => new ApiV1Error(SERVER, status, code, extra);
    const screens: readonly { name: string; key: string; vars?: Record<string, string | number>; say: (m: ReturnType<typeof msgIn>, l: Locale) => string }[] = [
      // Generate / Draw next round on the stage card (Task 11 wires the door's button to the same classifier).
      { name: "stage card: too few players", key: "americano.err.tooFewPlayers", vars: { players: 3 }, say: (m, l) => classifyActError(api("STAGE_NOT_READY", { reason: "americano_too_few_players", players: 3 }), m, l).text },
      { name: "stage card: round open", key: "americano.err.MEXICANO_ROUND_OPEN.one", vars: { round: 1, courts: "2" }, say: (m, l) => classifyActError(api("MEXICANO_ROUND_OPEN", { stage_id: "s", round: 1, courts: [2] }, 409), m, l).text },
      { name: "stage card: team entrant", key: "americano.err.AMERICANO_TEAM_ENTRANT", say: (m, l) => classifyActError(api("AMERICANO_TEAM_ENTRANT", { entrant_ids: ["e"] }), m, l).text },
      // The settings forms (the session settings' PATCH, the builder and the Format dialog's saves).
      { name: "settings: locked", key: "americano.err.AMERICANO_SETTINGS_LOCKED", say: (m) => settingsSaveErrorText(api("AMERICANO_SETTINGS_LOCKED", { stageId: "s" }, 409), m, "fallback") },
      { name: "settings: timed without minutes", key: "americano.err.AMERICANO_ROUND_MINUTES_REQUIRED", vars: { min: 5, max: 120 }, say: (m) => settingsSaveErrorText(api("AMERICANO_ROUND_MINUTES_REQUIRED", { min: 5, max: 120 }), m, "fallback") },
      { name: "settings: chess (F5, Task 3 deferral)", key: "divset.err.chessIndividualOnly", say: (m) => settingsSaveErrorText(api("CHESS_INDIVIDUAL_ONLY", {}), m, "fallback") },
      // The stage rules editor: a stage's own share, refused at save (CONFIG_INVALID on the field).
      { name: "rules editor: share", key: "rules.err.pairRoundShare", say: (m) => rulesWriteErrorText(api("CONFIG_INVALID", { issues: [{ path: ["abandonPolicy"], message: PAIR_ROUND_SHARE_REFUSED }] }), m) },
      // The duplicates/merge dialog.
      { name: "merge dialog", key: "americano.err.MERGE_SEATED_TOGETHER.named", vars: { round: 2 }, say: (m) => mergeErrorText(api("MERGE_SEATED_TOGETHER", { stage_id: "s", round: 2 }), "merge", m) },
      // The pad / console: a settle on an americano abandon.
      { name: "pad: settle", key: "engineErrorReason.SETTLE_NOT_APPLICABLE.pair_round_abandon", say: (m, l) => scoringErrorText("SETTLE_NOT_APPLICABLE", SERVER, m, "schedule.error.failed", { reason: "pair_round_abandon" }, l) },
    ];
    let checked = 0;
    for (const s of screens)
      for (const locale of LOCALES) {
        const out = s.say(msgIn(locale), locale);
        expect(out, `${s.name} in ${locale}`).toBe(t(DICTS[locale], s.key, s.vars));
        expect(out, `${s.name} in ${locale}: echoed the server`).not.toContain(SERVER);
        if (locale !== "en") expect(out, `${s.name} in ${locale}: untranslated`).not.toBe(t(DICTS.en, s.key, s.vars));
        checked++;
      }
    expect(checked).toBe(screens.length * 4);
    expect(checked).toBe(36);
  });

  it("RB7-M6 the stage card refreshes on an open round (its board may be stale) and on no other americano refusal", async () => {
    const { ApiV1Error } = await import("@/lib/client-v1");
    const { classifyActError } = await import("@/components/v2/stages-panel");
    const m = msgIn("es");
    const open = classifyActError(new ApiV1Error(SERVER, 409, "MEXICANO_ROUND_OPEN", { stage_id: "s", round: 1, courts: [2] }), m, "es");
    expect(open).toEqual({ tone: "warning", text: t(DICTS.es, "americano.err.MEXICANO_ROUND_OPEN.one", { round: 1, courts: "2" }), refresh: true });
    const few = classifyActError(new ApiV1Error(SERVER, 422, "STAGE_NOT_READY", { reason: "americano_too_few_players", players: 3 }), m, "es");
    expect(few).toEqual({ tone: "warning", text: t(DICTS.es, "americano.err.tooFewPlayers", { players: 3 }), refresh: false });
  });
});

// T15 fix wave (review m10): every americano/mexicano screen word is said in the reader's language - es read "Walkover" on a forfeited
// court where the rest of the es product says "incomparecencia" (forfeit.tagFull.walkover). A word left as the English is allowed only
// where it IS that language's word, named here with its reason; anything else identical to en is untranslated copy.
const SAME_AS_EN_ON_PURPOSE: Readonly<Record<Exclude<Locale, "en">, Readonly<Record<string, string>>>> = {
  es: { "americano.pts": "Pts - the es points abbreviation (puntos)" },
  fr: { "americano.pts": "Pts - the fr points abbreviation (points)", "americano.rotation": "Rotation - the fr word" },
  nl: { "americano.games": "Games - the nl padel word for games", "americano.score": "Score - the nl word" },
};

describe("W7a T15 m10 every americano.* word is translated", () => {
  it("W7a T15 m10 no americano.* key in es/fr/nl is the English sentence, except the named cognates", () => {
    const keys = Object.keys(en).filter((k) => k.startsWith("americano."));
    expect(keys.length, "anti-vacuity: americano keys checked").toBeGreaterThan(60);
    expect((es as Record<string, string>)["americano.walkover"], "es says walkover as the product does elsewhere").toBe(
      (es as Record<string, string>)["forfeit.tagFull.walkover"]!.replace(/^./, (c) => c.toUpperCase()),
    );
    for (const locale of LOCALES.filter((l): l is Exclude<Locale, "en"> => l !== "en")) {
      const d = DICTS[locale] as Record<string, string>;
      // A value made of placeholders alone ("{venue} {n}") has no word to translate; any letter outside them still counts.
      const same = keys.filter((k) => d[k] === (en as Record<string, string>)[k] && /\p{L}/u.test(d[k]!.replace(/\{[^}]*\}/g, "")));
      expect(same.sort(), `${locale}: untranslated americano copy`).toEqual(Object.keys(SAME_AS_EN_ON_PURPOSE[locale]).sort());
    }
  });
});
