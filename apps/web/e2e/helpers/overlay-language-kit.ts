// The R62 language sweep's dictionary half (e2e/cricket-overlay-language.spec.ts), kept free of Playwright so a unit test can drive it
// (src/components/overlay/__tests__/overlay-language-ruling.test.ts).
//
// R62: "Every overlay word is in the org's language". The sweep judges the served page against THE DICTIONARIES THEMSELVES, key by key:
// an English value that survives in a non-English render is a leak - but only where the locale words the key DIFFERENTLY. Where the
// locale's value is the English one (or one contains the other) the page cannot tell the two apart, so the key cannot be swept, and
// before this file the sweep dropped every such key silently: a dictionary entry copied from English and never translated left the
// sweep exactly as green as a deliberate cognate (WBR m3).
//
// Now the exemption is an explicit allow-list: `RULED[locale]` names every key the sweep may not judge, each with the one-line reason it
// is exempt. A key the sweep cannot judge that is NOT named here is a failure (the dictionary holds copied English nobody ruled on), and
// so is a name here that no longer needs the exemption (the translation has since moved). Too short to carry a word (under four
// characters: "OV", "CRR", "RRR", "LBW", "OUT") and placeholder values stay excluded by construction, as before.
//
// DICTIONARY RULING OWED - owner to confirm. The reasons below are the implementer's reading of the dictionaries, not an owner ruling:
// in particular the cricket dismissal and moment vocabulary (BOWLED, CAUGHT, WICKET ...) is English in es, fr and nl alike. If the owner
// rules that any of it is to be translated, its entry leaves this list and the sweep starts judging it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Locale = "en" | "es" | "fr" | "nl";
export type SweepLocale = Exclude<Locale, "en">;
export const SWEEP_LOCALES: readonly SweepLocale[] = ["es", "fr", "nl"];

export const dict = (loc: Locale): Record<string, string> =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/dictionaries/${loc}/public.json`, import.meta.url)), "utf8")) as Record<string, string>;

const BRAND = "the product's own name, never translated";
const LAW = "cricket's own vocabulary (dismissals, moments, scoring terms), kept in English in this locale's dictionary";
const LOAN = "an English loanword this locale uses as is";
const PREFIX = "the locale's abbreviation is a prefix of the English one, so the two cannot be told apart in a render";
const LONGER = "the locale's word contains the English one, so the two cannot be told apart in a render";

/** `reason` for each of `keys`. */
const because = (reason: string, keys: readonly string[]): Record<string, string> => Object.fromEntries(keys.map((k) => [k, reason]));

/** The cricket dismissal and moment words, in English in every sweep locale (the `how` table is `moments.tsx`'s `HOW_KEY`). */
const CRICKET_LAW = because(LAW, [
  "overlay.moment.four", "overlay.moment.wicket",
  "overlay.moment.wicket.runout", "overlay.moment.wicket.hitwicket", "overlay.moment.wicket.retired",
  "overlay.moment.wicket.obstructed", "overlay.moment.wicket.timedout", "overlay.moment.wicket.hitballtwice",
  "overlay.cricket.how.bowled", "overlay.cricket.how.caught", "overlay.cricket.how.runout", "overlay.cricket.how.stumped",
  "overlay.cricket.how.hitwicket", "overlay.cricket.how.retired", "overlay.cricket.how.obstructed",
  "overlay.cricket.how.timedout", "overlay.cricket.how.hitballtwice",
]);

/** Every key the sweep may not judge, per locale, with why. Read it as the owner's to-do list: each line is a word still in English. */
export const RULED: Record<SweepLocale, Readonly<Record<string, string>>> = {
  es: {
    ...because(BRAND, ["overlay.watermark.alt"]),
    ...CRICKET_LAW,
    ...because(PREFIX, ["overlay.scene.count.minutes"]),
    ...because(LONGER, ["overlay.slate.pillResult"]),
  },
  fr: {
    ...because(BRAND, ["overlay.watermark.alt"]),
    ...CRICKET_LAW,
    ...because(LAW, ["overlay.toss.kicker"]),
    ...because(LOAN, ["overlay.moment.goalKind.penalty", "overlay.moment.goalKind.stroke", "overlay.moment.goalKind.penaltyCorner", "overlay.cricket.score"]),
    ...because(PREFIX, ["overlay.scene.count.minutes", "overlay.scene.count.seconds", "overlay.cricket.sixes"]),
  },
  nl: {
    ...because(BRAND, ["overlay.watermark.alt"]),
    ...CRICKET_LAW,
    ...because(LAW, ["overlay.toss.kicker", "overlay.cricket.runs.other", "overlay.cricket.bowler", "overlay.cricket.runRate", "overlay.cricket.strikeRate", "overlay.slate.topBowler"]),
    ...because(LOAN, ["overlay.header.live", "overlay.moment.goal"]),
    ...because(PREFIX, ["overlay.scene.count.minutes", "overlay.scene.count.seconds"]),
    ...because(LONGER, ["overlay.card.match", "overlay.toss.bowl"]),
  },
};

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
