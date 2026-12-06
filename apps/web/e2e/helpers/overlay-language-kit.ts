// The R62 language sweep's dictionary half (e2e/cricket-overlay-language.spec.ts), kept free of Playwright so a unit test can drive it
// (src/components/overlay/__tests__/overlay-language-ruling.test.ts).
//
// R62: "Every overlay word is in the org's language". The sweep judges the served page against THE DICTIONARIES THEMSELVES, key by key:
// an English value that survives in a non-English render is a leak - but only where the locale words the key DIFFERENTLY. Where the
// locale's value is the English one (or one contains the other) the page cannot tell the two apart, so the key cannot be swept, and
// before this file the sweep dropped every such key silently: a dictionary entry copied from English and never translated left the
// sweep exactly as green as a deliberate cognate (WBR m3).
//
// Now the exemption is an explicit allow-list: `RULED[locale]` names every key the sweep may not judge, each filed under one of four
// rulings (`RULING_REASON` says what each means). A key the sweep cannot judge that is NOT named here is a failure (the dictionary holds
// copied English nobody ruled on), and so is a name here that no longer needs the exemption (the translation has since moved). Each
// ruling is also CHECKED against the dictionaries (`rulingMismatches`): a key filed "identical everywhere" that a sibling locale
// translates is a failure, so a reason cannot overclaim. Values that are not judged at all, by construction and as before: those with
// a placeholder, and those under four characters ("OV", "CRR", "RRR", "LBW", "OUT" - codes and abbreviations that stay identical).
//
// OWNER RULED (2026-12-02, "ok" to the recommendation): KEEP the 25 words English, so nothing is owed (`OWNER_RULING_OWED` is empty).
// "sibling-translates" (13 of them: fr 5, nl 8): another sweep locale words the key, this one keeps the English. "dismissal-phrase" (12
// keys): the multi-word English dismissal phrases ("obstructing the field", "hit the ball twice", "timed out" ...), English in all four
// dictionaries. Both stay filed here with the owner's reason, never translated; a ruling the dictionaries do not bear out still fails
// (`rulingMismatches`), and if the owner later rules that one is to be translated, its entry leaves `RULED` and the sweep judges it at
// once. `ownerRulingList()` prints whatever is owed (nothing now) with the siblings' values.
//
// A 26TH WORD, after the owner's list (groups 1-2 G4a review I5): fr `overlay.reason.obstruction`, filed under "sibling-translates"
// (es and nl translate it; fr is the genuine French word "Obstruction", the very word its UI dictionary's `reason.obstruction` carries).
// It is NOT among the owner's 25, so it does NOT carry his reason: `AFTER_THE_OWNER_RULING` names it with its own, which says so, and
// the unit test pins that list to exactly the named entries and every other owner-gated row to the owner's own list, so no other key
// can join under a reason of its own. It is listed in the PR body for the owner to confirm (or to rule it translated).
//
// FOUR CHESS WORDS joined it with group 3 (H2): fr `overlay.chess.rung.armageddon`, nl `overlay.chess.rung.armageddon`,
// nl `overlay.chess.variant.rapid` and nl `overlay.chess.rung.rapid`. Same shape: each locale keeps the term its UI dictionary already
// uses for the chess tie-break ladder (Armageddon; Dutch "Rapid") while a sibling translates it (es Armagedón / Rápida, fr Rapide).
// Each carries its own reason and waits for the owner. The rest of the chess words are translated, or need no ruling: BLITZ is
// spelt alike everywhere (`IDENTICAL`), and fr RAPIDE merely contains the English RAPID (translated-but-overlapping).
//
// A SIXTH after the owner's list, from CI (PR #1367): fr `overlay.moment.score`. The R62 e2e takes each judged key's own word out of the page
// text and flags any judged key whose ENGLISH value still stands; fr's cricket score cell is the owner's kept "SCORE", so a judged fr
// "POINTS" for the English "SCORE" read as a leak on a correct page. fr now keeps SCORE for the slab too (same word, one spelling) and the
// row waits for the owner like the others; the unit test holds every locale to "no judged key's English value is a kept word".
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Locale = "en" | "es" | "fr" | "nl";
export type SweepLocale = Exclude<Locale, "en">;
export const SWEEP_LOCALES: readonly SweepLocale[] = ["es", "fr", "nl"];

export const dict = (loc: Locale): Record<string, string> =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/dictionaries/${loc}/public.json`, import.meta.url)), "utf8")) as Record<string, string>;

/** `needle` as a whole phrase, case-sensitive (the dictionaries' own casing is the contract), not inside a longer word. The sweep's own
 *  matcher (e2e/cricket-overlay-language.spec.ts) and the unit test that guards it against ruled words share this one definition. */
export const asPhrase = (needle: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");

export type Ruling = "identical-everywhere" | "sibling-translates" | "dismissal-phrase" | "translated-but-overlapping";

/** The owner's ruling on the two rulings that were owed (a sibling locale words the key but this one keeps English; the multi-word
 *  dismissal phrases). What each means is the key's own: `rulingMismatches` checks the dictionaries bear it out. */
const OWNER_KEPT_ENGLISH = "owner ruling 2026-12-02: kept English (loanword / the sport's own term)";

export const RULING_REASON: Record<Ruling, string> = {
  "identical-everywhere": "the brand name, or a one-word sport term (cricket, chess blitz) every dictionary spells alike (no ruling owed)",
  "sibling-translates": OWNER_KEPT_ENGLISH,
  "dismissal-phrase": OWNER_KEPT_ENGLISH,
  "translated-but-overlapping": "translated here; the locale's word contains or abbreviates the English one, so a substring judge cannot tell them apart in a render (no ruling owed)",
};

/** Keys filed under an owner-gated ruling AFTER the owner's 2026-12-02 list of 25 (G4a review I5): each carries its OWN one-line reason,
 *  never the owner's words, and is listed in the PR body for him to confirm. The unit test holds this to exactly these entries (a new
 *  word is a deliberate edit of that pin, with the owner told), and holds every other owner-gated row to the owner's own list. */
export const AFTER_THE_OWNER_RULING: Record<SweepLocale, Readonly<Record<string, string>>> = {
  es: {},
  fr: {
    "overlay.reason.obstruction":
      "filed after the owner's 25, awaiting his confirmation: es and nl translate it; fr is the genuine French word 'Obstruction' (the UI dictionary's reason.obstruction says the same)",
    "overlay.chess.rung.armageddon":
      "filed after the owner's 25, awaiting his confirmation: es translates it (Armagedón); fr keeps 'Armageddon', the name of the chess tie-break game itself, as its UI dictionary does",
    "overlay.moment.score":
      "filed after the owner's 25, awaiting his confirmation: es and nl translate it (PUNTOS, STAND); fr keeps 'SCORE', as the cricket score cell does (the owner's own row), so the served fr page spells the one word one way",
  },
  nl: {
    "overlay.chess.rung.armageddon":
      "filed after the owner's 25, awaiting his confirmation: es translates it (Armagedón); nl keeps 'Armageddon', the name of the chess tie-break game itself, as its UI dictionary does",
    "overlay.chess.variant.rapid":
      "filed after the owner's 25, awaiting his confirmation: es and fr translate it (Rápida, Rapide); nl keeps 'Rapid', the Dutch chess term, as its UI dictionary's variant labels do",
    "overlay.chess.rung.rapid":
      "filed after the owner's 25, awaiting his confirmation: es and fr translate it (Rápida, Rapide); nl keeps 'Rapid', the Dutch chess term, as its UI dictionary's tie-break rung labels do",
  },
};

/** The one-line reason a key is filed under: its own when it joined after the owner's list, else its ruling's. */
export const reasonOf = (loc: SweepLocale, key: string): string => AFTER_THE_OWNER_RULING[loc][key] ?? RULING_REASON[RULED[loc][key]!];

/** The rulings the owner has not made: none (he kept all 25 words English on 2026-12-02). The other two are facts the dictionaries
 *  themselves show. A ruling put back here is listed by `ownerRulingList` again. */
export const OWNER_RULING_OWED: readonly Ruling[] = [];

/** The multi-word dismissal phrases: the moment table's lower-case ones and the `how` table's upper-case ones (`moments.tsx` `HOW_KEY`). */
const DISMISSAL_PHRASES = [
  "overlay.moment.wicket.runout", "overlay.moment.wicket.hitwicket", "overlay.moment.wicket.retired",
  "overlay.moment.wicket.obstructed", "overlay.moment.wicket.timedout", "overlay.moment.wicket.hitballtwice",
  "overlay.cricket.how.runout", "overlay.cricket.how.hitwicket", "overlay.cricket.how.retired",
  "overlay.cricket.how.obstructed", "overlay.cricket.how.timedout", "overlay.cricket.how.hitballtwice",
];
const IDENTICAL = [
  "overlay.watermark.alt", "overlay.moment.four", "overlay.moment.wicket",
  "overlay.cricket.how.bowled", "overlay.cricket.how.caught", "overlay.cricket.how.stumped",
  // Chess BLITZ: the loanword every dictionary (UI included) spells alike.
  "overlay.chess.variant.blitz", "overlay.chess.rung.blitz",
];

/** `ruling` for each of `keys`. */
const as = (ruling: Ruling, keys: readonly string[]): Record<string, Ruling> => Object.fromEntries(keys.map((k) => [k, ruling]));

/** Every key the sweep may not judge, per locale, with its ruling. Read the owed ones as the owner's to-do list. */
export const RULED: Record<SweepLocale, Readonly<Record<string, Ruling>>> = {
  es: {
    ...as("identical-everywhere", IDENTICAL),
    ...as("dismissal-phrase", DISMISSAL_PHRASES),
    ...as("translated-but-overlapping", ["overlay.scene.count.minutes", "overlay.slate.pillResult"]),
  },
  fr: {
    ...as("identical-everywhere", IDENTICAL),
    ...as("dismissal-phrase", DISMISSAL_PHRASES),
    ...as("sibling-translates", [
      "overlay.toss.kicker", "overlay.moment.goalKind.penalty", "overlay.moment.goalKind.stroke", "overlay.moment.goalKind.penaltyCorner", "overlay.cricket.score",
      // The 26th word (`AFTER_THE_OWNER_RULING`): the hockey suspension reasons copy the UI dictionary's words; "Obstruction" is French.
      "overlay.reason.obstruction",
      // The chess tie-break game keeps its name in French (es writes Armagedón); also `AFTER_THE_OWNER_RULING`.
      "overlay.chess.rung.armageddon",
      // The generic score slab's headline: fr keeps SCORE like the cricket score cell above (a judged "POINTS" collided with it on the served
      // page - the R62 sweep read the kept SCORE as English left over); also `AFTER_THE_OWNER_RULING`.
      "overlay.moment.score",
    ]),
    // RAPIDE: the French word contains the English RAPID, so a substring judge cannot tell them apart in a render.
    ...as("translated-but-overlapping", ["overlay.scene.count.minutes", "overlay.scene.count.seconds", "overlay.cricket.sixes", "overlay.chess.variant.rapid", "overlay.chess.rung.rapid"]),
  },
  nl: {
    ...as("identical-everywhere", IDENTICAL),
    ...as("dismissal-phrase", DISMISSAL_PHRASES),
    ...as("sibling-translates", [
      "overlay.toss.kicker", "overlay.header.live", "overlay.moment.goal", "overlay.cricket.runs.other", "overlay.cricket.bowler",
      "overlay.cricket.runRate", "overlay.cricket.strikeRate", "overlay.slate.topBowler",
      // Dutch chess keeps Rapid and Armageddon (es and fr word them); all three also `AFTER_THE_OWNER_RULING`.
      "overlay.chess.variant.rapid", "overlay.chess.rung.rapid", "overlay.chess.rung.armageddon",
    ]),
    ...as("translated-but-overlapping", ["overlay.scene.count.minutes", "overlay.scene.count.seconds", "overlay.card.match", "overlay.toss.bowl"]),
  },
};

type Dictionaries = Readonly<Record<Locale, Readonly<Record<string, string>>>>;
const isDismissalPhrase = (key: string, en: string): boolean => DISMISSAL_PHRASES.includes(key) && /\s/.test(en);

/** Where a ruling says something the dictionaries do not bear out, one message per key (empty when every ruling is true). */
export function rulingMismatches(loc: SweepLocale, all: Dictionaries, ruled: Readonly<Record<string, Ruling>> = RULED[loc]): string[] {
  const out: string[] = [];
  for (const [key, ruling] of Object.entries(ruled)) {
    const en = all.en[key];
    const own = all[loc][key];
    if (en === undefined || own === undefined) { out.push(`${loc} ${key}: not in both dictionaries`); continue; }
    const siblings = SWEEP_LOCALES.filter((l) => l !== loc).map((l) => all[l][key]);
    const keepsEnglish = own === en;
    const siblingTranslates = siblings.some((s) => s !== undefined && s !== en);
    const bad =
      ruling === "identical-everywhere" ? !keepsEnglish || siblingTranslates || isDismissalPhrase(key, en)
      : ruling === "sibling-translates" ? !keepsEnglish || !siblingTranslates
      : ruling === "dismissal-phrase" ? !keepsEnglish || siblingTranslates || !isDismissalPhrase(key, en)
      : keepsEnglish;
    if (bad) out.push(`${loc} ${key}: filed "${ruling}" but en=${JSON.stringify(en)} ${loc}=${JSON.stringify(own)} siblings=${JSON.stringify(siblings)}`);
  }
  return out;
}

export interface OwedRow { locale: SweepLocale; key: string; ruling: Ruling; en: string; own: string; siblings: Partial<Record<SweepLocale, string>> }

/** The owner's to-do list: every key whose ruling is owed, per locale, with the English value, this locale's and the siblings' (empty
 *  while nothing is owed; `owed` is a parameter so the list's own machinery can be driven with a ruling that is). */
export function ownerRulingList(
  all: Dictionaries = { en: dict("en"), es: dict("es"), fr: dict("fr"), nl: dict("nl") },
  owed: readonly Ruling[] = OWNER_RULING_OWED,
): OwedRow[] {
  return SWEEP_LOCALES.flatMap((locale) =>
    Object.entries(RULED[locale])
      .filter(([, ruling]) => owed.includes(ruling))
      .map(([key, ruling]) => ({
        locale, key, ruling, en: all.en[key]!, own: all[locale][key]!,
        siblings: Object.fromEntries(SWEEP_LOCALES.filter((l) => l !== locale).map((l) => [l, all[l][key]!])),
      })),
  );
}

export interface SweptKey { key: string; en: string; own: string }
export interface KeyClassification {
  /** The keys the sweep judges: the locale words them differently from English, neither value contains the other. */
  swept: SweptKey[];
  /** The keys exempt AND named in the allow-list (the owner's to-do list). */
  ruled: string[];
  /** The keys that cannot be judged and are NOT named in the allow-list: copied English nobody ruled on. */
  unruled: string[];
  /** Allow-list names that no longer need the exemption (the translation moved, or the key left the dictionary). */
  stale: string[];
  /** Overlay keys the locale's dictionary does not hold at all. */
  missing: string[];
}

/** Sort every overlay key of `en` for one locale. `ruled` is the allow-list (default: `RULED[loc]` is passed by the caller). */
export function classifyOverlayKeys(en: Readonly<Record<string, string>>, own: Readonly<Record<string, string>>, ruledKeys: Readonly<Record<string, string>>): KeyClassification {
  const out: KeyClassification = { swept: [], ruled: [], unruled: [], stale: [], missing: [] };
  const exempt = new Set<string>();
  for (const key of Object.keys(en).filter((k) => k.startsWith("overlay."))) {
    const e = en[key]!;
    const o = own[key];
    if (o === undefined) { out.missing.push(key); continue; }
    if (e.includes("{") || o.includes("{") || e.length < 4) continue;
    if (o === e || o.includes(e) || e.includes(o)) {
      exempt.add(key);
      (Object.hasOwn(ruledKeys, key) ? out.ruled : out.unruled).push(key);
      continue;
    }
    out.swept.push({ key, en: e, own: o });
  }
  out.stale = Object.keys(ruledKeys).filter((k) => !exempt.has(k));
  return out;
}

/** The keys the sweep compares for `loc`. */
export const sweptKeys = (loc: SweepLocale): SweptKey[] => classifyOverlayKeys(dict("en"), dict(loc), RULED[loc]).swept;
