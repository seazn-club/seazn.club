// The hall TV's words (hall TV court screens, Task 7): every label a design draws, the "link replaced" wording and the kiosk controls'
// own strings, in all four dictionaries. The dictionaries are read off DISK, one locale's file at a time, never through the loader that
// merges English over a hole: a locale that lacks a key would fall back to English on a real screen and read fine here otherwise.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { TV_LABEL_KEYS, type TvLabels } from "../../designs/types";
import { KIOSK_DICT_KEYS, kioskWordsFrom } from "@/components/kiosk/kiosk-words";
import { TV_LABEL_DICT_KEYS, TV_REPLACED_DICT_KEYS, TV_WALL_DICT_KEYS, tvLabelsFrom, tvReplacedLabelsFrom, tvWallWordsFrom } from "../tv-labels";

const DICT_DIR = resolve(__dirname, "../../../../dictionaries");
const fileOf = (locale: Locale): Record<string, string> => JSON.parse(readFileSync(resolve(DICT_DIR, locale, "public.json"), "utf8"));
const FILES: Record<Locale, Record<string, string>> = Object.fromEntries(LOCALES.map((l) => [l, fileOf(l)])) as Record<Locale, Record<string, string>>;

/** The labels whose words carry a placeholder the design fills in (`interpolate`): each names the ONE it must keep, in every locale. */
const TEMPLATES = { historyGame: "n", nextAt: "time", upNextAt: "time", standingsPool: "key" } as const satisfies Partial<Record<keyof TvLabels, string>>;

/** English words a translation may legitimately repeat (a brand, an international word, a sports term the locale also uses). Anything
 *  else that reads the same as the English is a copy nobody translated. */
const SAME_AS_ENGLISH: Record<Locale, readonly string[]> = {
  en: [],
  es: ["brand", "levelWon"],
  fr: ["brand", "levelWon", "standingsPoints"],
  nl: ["brand", "levelWon", "levelMid", "historyGame", "live", "offline"],
};

describe("the TV label dictionary keys: one key per label, every key in every locale", () => {
  it("names a dictionary key for exactly the labels a design draws (no label without a word, no word without a label)", () => {
    expect(Object.keys(TV_LABEL_DICT_KEYS).sort()).toEqual([...TV_LABEL_KEYS].sort());
    expect(TV_LABEL_KEYS.length, "anti-vacuity: the 28 labels (20 + the 8 of 6b)").toBe(28);
  });

  it("every label key, replaced-link key and control key is in EVERY locale's own file, as a non-empty string", () => {
    const keys = [...Object.values(TV_LABEL_DICT_KEYS), ...Object.values(TV_REPLACED_DICT_KEYS), ...Object.values(KIOSK_DICT_KEYS)];
    let checked = 0;
    for (const locale of LOCALES) {
      for (const key of keys) {
        const word = FILES[locale][key];
        expect(typeof word, `${locale}: ${key} is a string in the locale's own file`).toBe("string");
        expect(word!.trim(), `${locale}: ${key} is not empty`).not.toBe("");
        checked++;
      }
    }
    expect(LOCALES.length, "premise: the four shipped locales").toBe(4);
    expect(checked, "anti-vacuity: every key was checked in every locale").toBe(4 * (28 + 2 + 3));
  });

  it("a template keeps its placeholder, once, in every locale; no other label carries a brace", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const labels = tvLabelsFrom(FILES[locale]);
      for (const key of TV_LABEL_KEYS) {
        const braces = labels[key].match(/\{[^}]*\}/g) ?? [];
        const own = TEMPLATES[key as keyof typeof TEMPLATES];
        expect(braces, `${locale}.${key}`).toEqual(own === undefined ? [] : [`{${own}}`]);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: 28 labels x 4 locales").toBe(4 * 28);
    expect(Object.keys(TEMPLATES).length, "premise: the four templates of the seam (`types.ts` marks them TEMPLATE)").toBe(4);
  });

  it("a locale's words are its own: every label that reads the same as the English is on the short allow-list, and the rest differ", () => {
    const en = tvLabelsFrom(FILES.en);
    let differing = 0;
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      const labels = tvLabelsFrom(FILES[locale]);
      const same = TV_LABEL_KEYS.filter((k) => labels[k] === en[k]);
      expect(same.sort(), `${locale}: the untranslated words`).toEqual([...SAME_AS_ENGLISH[locale]].sort());
      differing += TV_LABEL_KEYS.length - same.length;
    }
    expect(differing, "anti-vacuity: most words differ from the English in every locale").toBeGreaterThan(3 * 20);
  });

  it("the English words follow the house voice: sentence case, no 'final', no trailing full stop on a short label", () => {
    const en = tvLabelsFrom(FILES.en);
    for (const key of TV_LABEL_KEYS) {
      expect(en[key], `en.${key} is not the key itself`).not.toBe(TV_LABEL_DICT_KEYS[key]);
      expect(en[key], `en.${key} says nothing about a "final"`).not.toMatch(/\bfinal/i);
    }
    for (const word of [...Object.values(tvReplacedLabelsFrom(FILES.en)), ...Object.values(kioskWordsFrom(FILES.en))]) expect(word).not.toMatch(/\bfinal/i);
    // The only sentences are the ones spoken in full (a body or a hint); a one-word chip or heading has no full stop.
    const SENTENCES = new Set<string>(["standingsBody", "unavailableBody", "scoreThisMatchHint"]);
    for (const key of TV_LABEL_KEYS) if (!SENTENCES.has(key)) expect(en[key], `en.${key}`).not.toMatch(/\.$/);
  });

  it("the reader's own word for a game point called advantage is the repo's existing dictionary entry, not a second copy", () => {
    expect(TV_LABEL_DICT_KEYS.advantage).toBe("matchCentre.level.advantage");
    for (const locale of LOCALES) expect(tvLabelsFrom(FILES[locale]).advantage, locale).toBe(FILES[locale]["matchCentre.level.advantage"]);
  });
});

describe("tvLabelsFrom and its two siblings", () => {
  it("reads each label from its key in the dictionary it is given (a sentinel dictionary proves the join, not the words)", () => {
    const sentinel = Object.fromEntries(Object.values(TV_LABEL_DICT_KEYS).map((k) => [k, `«${k}»`]));
    const labels = tvLabelsFrom(sentinel);
    for (const key of TV_LABEL_KEYS) expect(labels[key], key).toBe(`«${TV_LABEL_DICT_KEYS[key]}»`);
    expect(Object.keys(labels).sort()).toEqual([...TV_LABEL_KEYS].sort());
  });

  it("the replaced wording overrides ONLY the two unavailable words, and differs from the plain wording in every locale", () => {
    for (const locale of LOCALES) {
      const replaced = tvReplacedLabelsFrom(FILES[locale]);
      const plain = tvLabelsFrom(FILES[locale]);
      expect(Object.keys(replaced).sort()).toEqual(["unavailableBody", "unavailableTitle"]);
      expect(replaced.unavailableTitle, `${locale}: title`).not.toBe(plain.unavailableTitle);
      expect(replaced.unavailableBody, `${locale}: body`).not.toBe(plain.unavailableBody);
    }
  });

  it("the control strings are the three the kiosk controls speak: enter and exit full screen, and the wake-lock fallback", () => {
    const chrome = kioskWordsFrom(FILES.en);
    expect(Object.keys(chrome).sort()).toEqual(["fullscreenEnter", "fullscreenExit", "wakeLockUnsupported"]);
    expect(new Set(Object.values(chrome)).size, "three different strings").toBe(3);
  });
});

describe("the wall's own words (Task 8): the page marker and the empty wall", () => {
  it("are three entries, each in EVERY locale's own file as a non-empty string, and each read from its own key (a sentinel dictionary proves the join)", () => {
    expect(Object.keys(TV_WALL_DICT_KEYS).sort()).toEqual(["emptyBody", "emptyTitle", "page"]);
    let checked = 0;
    for (const locale of LOCALES) {
      for (const key of Object.values(TV_WALL_DICT_KEYS)) {
        expect(typeof FILES[locale][key], `${locale}: ${key}`).toBe("string");
        expect(FILES[locale][key]!.trim(), `${locale}: ${key} is not empty`).not.toBe("");
        checked++;
      }
    }
    expect(checked, "anti-vacuity: 3 words x 4 locales").toBe(12);
    const sentinel = Object.fromEntries(Object.values(TV_WALL_DICT_KEYS).map((k) => [k, `«${k}»`]));
    const words = tvWallWordsFrom(sentinel);
    for (const [name, key] of Object.entries(TV_WALL_DICT_KEYS)) expect(words[name as keyof typeof words], name).toBe(`«${key}»`);
  });

  it("the page marker is a template that keeps both of its placeholders, once each, in every locale; the empty-wall words carry none", () => {
    for (const locale of LOCALES) {
      const words = tvWallWordsFrom(FILES[locale]);
      expect(words.page.match(/\{[^}]*\}/g), `${locale}: page`).toEqual(expect.arrayContaining(["{n}", "{total}"]));
      expect(words.page.match(/\{[^}]*\}/g)!.length, `${locale}: page holds exactly two`).toBe(2);
      expect(words.emptyTitle.includes("{") || words.emptyBody.includes("{"), `${locale}: no brace in the empty words`).toBe(false);
    }
  });

  it("every other locale's wall words are its own (none reads as the English)", () => {
    const en = tvWallWordsFrom(FILES.en);
    let checked = 0;
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      const words = tvWallWordsFrom(FILES[locale]);
      for (const k of Object.keys(en) as (keyof typeof en)[]) {
        expect(words[k], `${locale}.${k}`).not.toBe(en[k]);
        checked++;
      }
    }
    expect(checked).toBe(9);
  });
});

