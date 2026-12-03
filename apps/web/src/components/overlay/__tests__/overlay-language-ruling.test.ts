// WBR m3: the R62 language sweep (e2e/cricket-overlay-language.spec.ts, CI-only) used to drop every overlay key whose translation equals,
// contains or is contained in the English value - silently, so copied English passed as a cognate. The exemption is now an explicit
// allow-list (e2e/helpers/overlay-language-kit.ts): this file holds the dictionaries to it, locally and in every vitest run.
//
// The dictionaries are read from disk as they are; the classifier is also driven with SYNTHETIC dictionaries, whose answers are written
// here from the rule's own definition, never from the kit.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOW_KEY } from "../designs/cricket/moments";
import {
  AFTER_THE_OWNER_RULING, OWNER_RULING_OWED, RULED, RULING_REASON, SWEEP_LOCALES, classifyOverlayKeys, dict, ownerRulingList, reasonOf, rulingMismatches, sweptKeys,
  type Ruling,
} from "../../../../e2e/helpers/overlay-language-kit";

const EN = dict("en");
const ALL = { en: EN, es: dict("es"), fr: dict("fr"), nl: dict("nl") };
const overlayKeys = Object.keys(EN).filter((k) => k.startsWith("overlay."));
/** The 26th word: not the owner's 25, filed after his list and carrying a reason of its own (kit `AFTER_THE_OWNER_RULING`). */
const TWENTY_SIXTH = { locale: "fr", key: "overlay.reason.obstruction" } as const;

describe("the overlay dictionaries against the language sweep's allow-list", () => {
  // Scope (WBR M4): values with a placeholder, and values of under four characters ("OV", "CRR", "RRR", "LBW", "OUT"), are never judged
  // and need no ruling; every other overlay value that a locale leaves equal to, or overlapping, the English one is named below.
  it("every overlay word of four or more characters, with no placeholder, that a locale leaves equal to or overlapping the English one is named in the allow-list, and every name is still needed - in each sweep locale", () => {
    expect(overlayKeys.length, "anti-vacuity: the English overlay namespace is not empty").toBeGreaterThan(0);
    let checked = 0;
    for (const loc of SWEEP_LOCALES) {
      const c = classifyOverlayKeys(EN, dict(loc), RULED[loc]);
      expect(c.missing, `${loc}: overlay keys the dictionary lacks`).toEqual([]);
      expect(c.unruled, `${loc}: copied English with no ruling - translate it, or name it in e2e/helpers/overlay-language-kit.ts with its reason`).toEqual([]);
      expect(c.stale, `${loc}: allow-list names the dictionary no longer needs - remove them`).toEqual([]);
      expect(c.swept.length, `${loc}: the sweep still judges words (0 = a sweep of nothing)`).toBeGreaterThan(0);
      expect(c.ruled.length, `${loc}: the allow-list is not empty (the dictionaries do hold English words)`).toBeGreaterThan(0);
      checked += c.swept.length + c.ruled.length;
    }
    console.log(`overlay keys sorted: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });

  // The owner's words (ruling 2026-12-02, "ok" to the recommendation): the 25 overlay words the sweep could not judge stay English.
  const OWNER_REASON = "owner ruling 2026-12-02: kept English (loanword / the sport's own term)";
  /** The owner's 12 dismissal phrases (kit `DISMISSAL_PHRASES`), frozen by name here. */
  const PHRASES_OF_OWNER = [
    "overlay.moment.wicket.runout", "overlay.moment.wicket.hitwicket", "overlay.moment.wicket.retired",
    "overlay.moment.wicket.obstructed", "overlay.moment.wicket.timedout", "overlay.moment.wicket.hitballtwice",
    "overlay.cricket.how.runout", "overlay.cricket.how.hitwicket", "overlay.cricket.how.retired",
    "overlay.cricket.how.obstructed", "overlay.cricket.how.timedout", "overlay.cricket.how.hitballtwice",
  ];

  /** The owner's own 13 sibling-translates rows (2026-12-02), frozen here BY NAME: the closed list a key must be on to carry his
   *  reason. A key filed under that ruling later is not his, whatever the kit says (G4a review I5). */
  const OWNERS_SIBLING_ROWS: Record<"es" | "fr" | "nl", readonly string[]> = {
    es: [],
    fr: ["overlay.toss.kicker", "overlay.moment.goalKind.penalty", "overlay.moment.goalKind.stroke", "overlay.moment.goalKind.penaltyCorner", "overlay.cricket.score"],
    nl: ["overlay.toss.kicker", "overlay.header.live", "overlay.moment.goal", "overlay.cricket.runs.other", "overlay.cricket.bowler", "overlay.cricket.runRate", "overlay.cricket.strikeRate", "overlay.slate.topBowler"],
  };

  it("every ruling carries a one-line reason; the owner's 25 words carry his, the 26th carries its own and says so, and no other key does either (closed lists)", () => {
    let checked = 0;
    let ownerRuled = 0;
    let own = 0;
    for (const loc of SWEEP_LOCALES) {
      for (const [key, ruling] of Object.entries(RULED[loc])) {
        const reason = reasonOf(loc, key);
        expect(reason.trim().length, `${loc} ${key}: a reason`).toBeGreaterThan(10);
        expect(reason, `${loc} ${key}: one line`).not.toMatch(/\n/);
        expect(key.startsWith("overlay."), `${loc} ${key}: an overlay key`).toBe(true);
        expect(reason.includes("OWNER RULING OWED"), `${loc} ${key}: nothing is flagged owed any more`).toBe(false);
        // The owner's words belong to the owner's keys ONLY: his 13 sibling rows by name, and the dismissal phrases (one list, all
        // locales). A key anywhere else, whatever its ruling, is not on his list.
        const onOwnersList =
          (ruling === "sibling-translates" && OWNERS_SIBLING_ROWS[loc].includes(key)) || (ruling === "dismissal-phrase" && PHRASES_OF_OWNER.includes(key));
        const isTwentySixth = loc === TWENTY_SIXTH.locale && key === TWENTY_SIXTH.key;
        expect(reason === OWNER_REASON, `${loc} ${key}: carries the owner's reason iff it is on the owner's list`).toBe(onOwnersList);
        if (onOwnersList) {
          expect(isTwentySixth, `${loc} ${key}`).toBe(false);
          ownerRuled++;
        }
        if (isTwentySixth) {
          // The reason says exactly what it is: not the owner's, who translates it, whose word it is, that the owner is to confirm it.
          expect(reason, "the 26th's own reason").toMatch(/after the owner's 25/);
          expect(reason).toMatch(/awaiting his confirmation/);
          expect(reason).toMatch(/es and nl translate it/);
          expect(reason).toMatch(/fr is the genuine French word 'Obstruction'/);
          own++;
        }
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    expect(ownerRuled, "13 sibling rows + 12 phrases in each of 3 locales").toBe(13 + 12 * SWEEP_LOCALES.length);
    expect(own, "exactly one key carries its own reason").toBe(1);
  });

  it("AFTER_THE_OWNER_RULING is exactly the 26th word, filed under sibling-translates and nowhere the owner's reason can reach it", () => {
    const named = SWEEP_LOCALES.flatMap((l) => Object.keys(AFTER_THE_OWNER_RULING[l]).map((k) => `${l} ${k}`));
    expect(named, "a second word is a deliberate edit of this pin, with the owner told").toEqual([`${TWENTY_SIXTH.locale} ${TWENTY_SIXTH.key}`]);
    for (const loc of SWEEP_LOCALES) {
      for (const key of Object.keys(AFTER_THE_OWNER_RULING[loc])) {
        expect(RULED[loc][key], `${loc} ${key}: filed under sibling-translates, never dismissal-phrase`).toBe("sibling-translates");
        expect(AFTER_THE_OWNER_RULING[loc][key], `${loc} ${key}: its own words, not the ruling's`).not.toBe(RULING_REASON["sibling-translates"]);
      }
    }
    // The closed list is the whole story: every sibling-translates row is the owner's or the 26th.
    for (const loc of SWEEP_LOCALES) {
      const filed = Object.entries(RULED[loc]).filter(([, r]) => r === "sibling-translates").map(([k]) => k).sort();
      expect(filed, `${loc}: sibling-translates = the owner's rows + the 26th`).toEqual([...OWNERS_SIBLING_ROWS[loc], ...Object.keys(AFTER_THE_OWNER_RULING[loc])].sort());
    }
  });

  // WBR M3: a reason that overclaims is worse than none. The first allow-list called every one of these "cricket vocabulary kept in
  // English", though es words TOSS and nl keeps RUNS/BOWLER/RUN RATE while es and fr translate them. Each ruling is held to the data.
  it("every ruling is true of the dictionaries: identical means all four agree, sibling-translates means one of the others words it, a dismissal phrase is multi-word English everywhere, overlapping means translated", () => {
    let checked = 0;
    for (const loc of SWEEP_LOCALES) {
      expect(rulingMismatches(loc, ALL), `${loc}: rulings the dictionaries do not bear out`).toEqual([]);
      checked += Object.keys(RULED[loc]).length;
    }
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    const rulings = new Set<Ruling>(SWEEP_LOCALES.flatMap((l) => Object.values(RULED[l])));
    expect([...rulings].sort(), "every ruling is used at least once (an unused one is dead weight)").toEqual(
      ["dismissal-phrase", "identical-everywhere", "sibling-translates", "translated-but-overlapping"],
    );
  });

  // Owner ruling 2026-12-02: KEEP the 25 words English - 13 sibling-translates rows (fr 5, nl 8) and the 12 dismissal-phrase keys. The
  // counts are the owner's own list; a ruling the dictionaries do not bear out still fails (`rulingMismatches`, above). A 26th
  // sibling-translates row (fr, G4a) follows his list and is told to him in the PR body: 14 rows, fr 6.
  it("the owner has ruled: nothing is owed, and his 25 words are filed as kept English - 13 sibling-translates rows and 12 dismissal-phrase keys, plus the 26th (fr 6, nl 8)", () => {
    expect(OWNER_RULING_OWED, "no ruling is owed any more").toEqual([]);
    expect(ownerRulingList(ALL), "the owner's list prints nothing owed").toEqual([]);
    const filed = (ruling: Ruling, loc: (typeof SWEEP_LOCALES)[number]) => Object.entries(RULED[loc]).filter(([, r]) => r === ruling).map(([k]) => k);
    const siblingRows = SWEEP_LOCALES.flatMap((l) => filed("sibling-translates", l).map((k) => `${l} ${k}`));
    expect(siblingRows.length, "fr 5 + nl 8 of the owner's, plus the 26th").toBe(13 + 1);
    expect([filed("sibling-translates", "es").length, filed("sibling-translates", "fr").length, filed("sibling-translates", "nl").length]).toEqual([0, 5 + 1, 8]);
    const phrases = new Set(SWEEP_LOCALES.flatMap((l) => filed("dismissal-phrase", l)));
    expect(phrases.size, "the 12 dismissal phrases").toBe(12);
    for (const l of SWEEP_LOCALES) expect(filed("dismissal-phrase", l).sort(), `${l} files the same 12`).toEqual([...phrases].sort());
    expect([...phrases].sort(), "the owner's phrases, by name").toEqual([...PHRASES_OF_OWNER].sort());
  });

  it("the owner's list still lists a ruling when one is owed: every owed key, per locale, with the English value and the siblings' words", () => {
    // Driven with a synthetic owed set (the production one is empty), so the list's machinery is not left untested.
    const list = ownerRulingList(ALL, ["sibling-translates"]);
    expect(list.length, "anti-vacuity: the 13 sibling-translates rows and the 26th").toBe(14);
    for (const row of list) {
      expect(row.ruling, `${row.locale} ${row.key}`).toBe("sibling-translates");
      expect(row.own, `${row.locale} ${row.key}: the locale keeps the English`).toBe(row.en);
      expect(Object.keys(row.siblings).sort(), `${row.locale} ${row.key}: both siblings are shown`).toEqual(SWEEP_LOCALES.filter((l) => l !== row.locale).sort());
    }
    // The nl words the reviewer named, which es and fr translate (the positive pair for "sibling-translates").
    const nl = list.filter((r) => r.locale === "nl").map((r) => r.key);
    for (const key of ["overlay.cricket.runs.other", "overlay.cricket.bowler", "overlay.cricket.runRate", "overlay.cricket.strikeRate", "overlay.slate.topBowler"]) {
      expect(nl, `nl ${key}`).toContain(key);
    }
    // The 26th is on the list the owner is shown, with the siblings' words that make it a sibling-translates row.
    const twentySixth = list.find((r) => r.locale === TWENTY_SIXTH.locale && r.key === TWENTY_SIXTH.key);
    expect(twentySixth, "the 26th word is listed").toBeDefined();
    expect(twentySixth!.siblings, "es and nl word it").toEqual({ es: "Obstrucción", nl: "Belemmering" });
    expect(ownerRulingList(ALL, ["dismissal-phrase"]).length, "12 phrases in each of es, fr, nl").toBe(36);
  });

  it("the sweep's compared keys are exactly the sorted-in ones (the spec reads `sweptKeys`)", () => {
    for (const loc of SWEEP_LOCALES) {
      const own = dict(loc);
      const c = classifyOverlayKeys(EN, own, RULED[loc]);
      expect(sweptKeys(loc).map((k) => k.key)).toEqual(c.swept.map((k) => k.key));
      for (const k of sweptKeys(loc)) {
        expect(k.own, `${loc} ${k.key}: judged only where the locale words it differently`).not.toBe(k.en);
        expect(k.own.includes(k.en) || k.en.includes(k.own), `${loc} ${k.key}: neither contains the other`).toBe(false);
      }
    }
  });

  // The out panel's words (WBR m3): the dismissal table the panel draws from. Each is either judged by the sweep or named in the
  // allow-list - none escapes unseen (a kind the panel gains without a key here is `cricket-strip.test.tsx`'s to refuse).
  it("every dismissal word the out panel draws is judged by the sweep or ruled, in each locale; a word shorter than four characters is a code", () => {
    let checked = 0;
    for (const loc of SWEEP_LOCALES) {
      const swept = new Set(sweptKeys(loc).map((k) => k.key));
      for (const key of Object.values(HOW_KEY)) {
        const en = EN[key]!;
        const own = dict(loc)[key]!;
        const how = en.length < 4 ? "code" : swept.has(key) ? "swept" : Object.hasOwn(RULED[loc], key) ? "ruled" : "UNACCOUNTED";
        expect(how, `${loc} ${key} ("${en}" / "${own}")`).not.toBe("UNACCOUNTED");
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every dismissal word in every locale").toBe(SWEEP_LOCALES.length * Object.values(HOW_KEY).length);
  });
});

describe("classifyOverlayKeys: the rule, on dictionaries written here", () => {
  const en = {
    "overlay.a.swept": "Starting soon",
    "overlay.b.same": "Wicket",
    "overlay.c.ownLonger": "Result",
    "overlay.d.enLonger": "Minutes",
    "overlay.e.placeholder": "Over {n}",
    "overlay.f.short": "OV",
    "overlay.g.gone": "Break",
    "other.namespace": "Skipped entirely",
  };
  const own = {
    "overlay.a.swept": "Comienza pronto",
    "overlay.b.same": "Wicket",
    "overlay.c.ownLonger": "Resultado",
    "overlay.d.enLonger": "Min",
    "overlay.e.placeholder": "Over {n}",
    "overlay.f.short": "OV",
    "other.namespace": "Skipped entirely",
  };

  it("sorts each key by the rule: translated, copied, own contains English, English contains own; placeholder, short, other namespace skipped; missing reported", () => {
    const c = classifyOverlayKeys(en, own, {});
    expect(c.swept.map((k) => k.key)).toEqual(["overlay.a.swept"]);
    expect(c.unruled, "equal, own contains en, en contains own - in the dictionary's order").toEqual(["overlay.b.same", "overlay.c.ownLonger", "overlay.d.enLonger"]);
    expect(c.missing).toEqual(["overlay.g.gone"]);
    expect(c.ruled).toEqual([]);
    expect(c.stale).toEqual([]);
  });

  it("an exempt key named in the allow-list is ruled, not unruled - and a name whose translation has moved on is stale", () => {
    const ruled = { "overlay.b.same": "identical-everywhere", "overlay.a.swept": "identical-everywhere" };
    const c = classifyOverlayKeys(en, own, ruled);
    expect(c.ruled).toEqual(["overlay.b.same"]);
    expect(c.unruled.sort()).toEqual(["overlay.c.ownLonger", "overlay.d.enLonger"]);
    expect(c.stale, "overlay.a.swept is translated, so ruling it exempt is a stale name").toEqual(["overlay.a.swept"]);
  });

  it("a name for a key the dictionary no longer holds is stale", () => {
    expect(classifyOverlayKeys(en, own, { "overlay.zzz.removed": "gone" }).stale).toEqual(["overlay.zzz.removed"]);
  });

  it("a second call and an empty dictionary: the same answer, and nothing to sort sorts to nothing", () => {
    const first = classifyOverlayKeys(en, own, {});
    expect(classifyOverlayKeys(en, own, {})).toEqual(first);
    const none = classifyOverlayKeys({}, {}, {});
    expect(none).toEqual({ swept: [], ruled: [], unruled: [], stale: [], missing: [] });
  });
});

describe("rulingMismatches: a ruling the data does not bear out is reported, one the data bears out is not", () => {
  const TOSS = "overlay.toss.kicker";
  const PHRASE = "overlay.moment.wicket.runout";
  const ONE = "overlay.cricket.how.bowled";
  const all = {
    en: { [TOSS]: "TOSS", [PHRASE]: "run out", [ONE]: "BOWLED" },
    es: { [TOSS]: "SORTEO", [PHRASE]: "run out", [ONE]: "BOWLED" },
    fr: { [TOSS]: "TOSS", [PHRASE]: "run out", [ONE]: "BOWLED" },
    nl: { [TOSS]: "TOSS", [PHRASE]: "run out", [ONE]: "BOWLED" },
  };

  it("identical-everywhere is refused where a sibling translates, and for a multi-word dismissal phrase; accepted for a one-word term every locale spells alike", () => {
    expect(rulingMismatches("fr", all, { [TOSS]: "identical-everywhere" }).join("|"), "es words it SORTEO").toContain(TOSS);
    expect(rulingMismatches("fr", all, { [PHRASE]: "identical-everywhere" }).join("|"), "a dismissal phrase is the owner's to rule").toContain(PHRASE);
    expect(rulingMismatches("fr", all, { [ONE]: "identical-everywhere" })).toEqual([]);
  });

  it("sibling-translates is accepted where a sibling translates and this locale keeps English, refused where nobody does or this locale translates", () => {
    expect(rulingMismatches("fr", all, { [TOSS]: "sibling-translates" })).toEqual([]);
    expect(rulingMismatches("es", all, { [TOSS]: "sibling-translates" }).join("|"), "es translates it itself").toContain(TOSS);
    expect(rulingMismatches("fr", all, { [ONE]: "sibling-translates" }).join("|"), "no sibling translates it").toContain(ONE);
  });

  it("dismissal-phrase is accepted for multi-word English everywhere, refused for a one-word term and for a phrase a sibling translates; translated-but-overlapping is refused where the locale kept English", () => {
    expect(rulingMismatches("fr", all, { [PHRASE]: "dismissal-phrase" })).toEqual([]);
    expect(rulingMismatches("fr", all, { [ONE]: "dismissal-phrase" }).join("|")).toContain(ONE);
    expect(rulingMismatches("fr", { ...all, es: { ...all.es, [PHRASE]: "eliminado" } }, { [PHRASE]: "dismissal-phrase" }).join("|"), "es translates it").toContain(PHRASE);
    expect(rulingMismatches("fr", all, { [ONE]: "translated-but-overlapping" }).join("|"), "fr keeps the English").toContain(ONE);
  });

  it("the 26th word is true of the real dictionaries: fr keeps the English and es and nl translate it, and fr's UI word is the same word", () => {
    // The data side of the new row (rulingMismatches holds it too): each locale's public word copies its UI word.
    const ui = (loc: "en" | "es" | "fr" | "nl"): string => (JSON.parse(readFileSync(fileURLToPath(new URL(`../../../dictionaries/${loc}/ui.json`, import.meta.url)), "utf8")) as Record<string, string>)["reason.obstruction"]!;
    const key = TWENTY_SIXTH.key;
    expect(RULED.fr[key]).toBe("sibling-translates");
    expect(rulingMismatches("fr", ALL, { [key]: "sibling-translates" }), "the data bears the ruling out").toEqual([]);
    expect(ALL.fr[key]).toBe(ui("fr"));
    expect(ALL.fr[key], "fr keeps the English").toBe(ALL.en[key]);
    expect(ALL.es[key], "es translates it").not.toBe(ALL.en[key]);
    expect(ALL.nl[key], "nl translates it").not.toBe(ALL.en[key]);
    // ... and the ruling is refused the moment that stops being true (the negative pair): nobody translates it, or fr translates it.
    const nobody = { ...ALL, es: { ...ALL.es, [key]: ALL.en[key]! }, nl: { ...ALL.nl, [key]: ALL.en[key]! } };
    expect(rulingMismatches("fr", nobody, { [key]: "sibling-translates" }).join("|"), "no sibling translates it").toContain(key);
    expect(rulingMismatches("fr", { ...ALL, fr: { ...ALL.fr, [key]: "Obstruction (fr)" } }, { [key]: "sibling-translates" }).join("|"), "fr translates it itself").toContain(key);
  });

  it("a key missing from a dictionary is reported, and an empty allow-list reports nothing", () => {
    expect(rulingMismatches("fr", all, { "overlay.zzz.absent": "identical-everywhere" })).toEqual(["fr overlay.zzz.absent: not in both dictionaries"]);
    expect(rulingMismatches("fr", all, {})).toEqual([]);
  });
});
