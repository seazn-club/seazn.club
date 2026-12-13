// The channel's words: every key in all four languages, translated, and the words the product has already used for the same
// thing read from where it wrote them. "TBC" is held to the sentence the desk tells an organiser about this very screen.
import { describe, expect, it } from "vitest";
import enPublic from "@/dictionaries/en/public.json";
import esPublic from "@/dictionaries/es/public.json";
import frPublic from "@/dictionaries/fr/public.json";
import nlPublic from "@/dictionaries/nl/public.json";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { PLAY_WORD_KEYS } from "@/components/overlay/designs/clock-goal/labels";
import { kioskWordsFrom } from "@/components/kiosk/kiosk-words";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { channelWords, slideshowLabels } from "@/server/slideshow-labels";

const UI: Record<Locale, Record<string, string>> = { en: enUi, es: esUi, fr: frUi, nl: nlUi };
const PUBLIC: Record<Locale, Record<string, string>> = { en: enPublic, es: esPublic, fr: frPublic, nl: nlPublic };

/** The keys this screen added, and those whose word one language happens to share with English. */
const NEW_KEYS = ["slideshow.scene.table", "slideshow.scene.results", "slideshow.liveOf", "slideshow.startsAt", "slideshow.tbc", "slideshow.cut", "slideshow.phoneNote.title", "slideshow.phoneNote.body", "slideshow.phoneNote.copy", "slideshow.phoneNote.copied"] as const;
const SHARED: ReadonlySet<string> = new Set([]);

describe("the channel's words", () => {
  it("each new key exists in four languages, and es, fr and nl are translated", () => {
    let checked = 0;
    for (const key of NEW_KEYS) {
      for (const locale of LOCALES) {
        expect(UI[locale][key], `${locale} ${key}`).toEqual(expect.any(String));
        expect(UI[locale][key]!.trim(), `${locale} ${key}`).not.toBe("");
        if (locale !== "en" && !SHARED.has(`${locale} ${key}`)) expect(UI[locale][key], `${locale} ${key}`).not.toBe(UI.en[key]);
        checked++;
      }
    }
    console.log(`channel words: ${checked} translations checked`);
    expect(checked).toBe(NEW_KEYS.length * 4);
  });

  it("answers one language throughout, the board's own labels with it", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const words = channelWords(locale);
      expect(words).toMatchObject(slideshowLabels(locale) as unknown as Record<string, unknown>);
      expect(words.scene).toEqual({
        table: UI[locale]["slideshow.scene.table"],
        upnext: PUBLIC[locale]["tv.upNext"],
        bracket: UI[locale]["bracket.title"],
        results: UI[locale]["slideshow.scene.results"],
        live: UI[locale]["chip.live"],
      });
      expect([words.liveOf, words.startsAt, words.tbc, words.cut]).toEqual([
        UI[locale]["slideshow.liveOf"],
        UI[locale]["slideshow.startsAt"],
        UI[locale]["slideshow.tbc"],
        UI[locale]["slideshow.cut"],
      ]);
      // One thing, named once: the public site's champion words and the court screens' feed words.
      expect([words.champion, words.jointWinners, words.reconnecting, words.offline]).toEqual([
        PUBLIC[locale]["table.champion"],
        PUBLIC[locale]["title.joint"],
        PUBLIC[locale]["tv.reconnecting"],
        PUBLIC[locale]["tv.offline"],
      ]);
      // The phone note's four words, each from its own key.
      expect(words.phoneNote).toEqual({
        title: UI[locale]["slideshow.phoneNote.title"],
        body: UI[locale]["slideshow.phoneNote.body"],
        copy: UI[locale]["slideshow.phoneNote.copy"],
        copied: UI[locale]["slideshow.phoneNote.copied"],
      });
      expect(words.liveOf).toContain("{index}");
      expect(words.liveOf).toContain("{of}");
      // The bracket's headings are the console's own round names.
      for (const [word, key] of [
        ["roundOf", "bracket.round.roundOf"],
        ["quarter", "bracket.round.quarter"],
        ["semi", "bracket.round.semi"],
        ["thirdPlace", "bracket.round.thirdPlace"],
        ["losersRound", "bracket.round.losersRound"],
        ["winnersFinal", "bracket.round.winnersFinal"],
        ["losersFinal", "bracket.round.losersFinal"],
      ] as const) {
        expect(words.rounds[word], `${locale} ${key}`).toBe(UI[locale][key]);
      }
      expect(words.rounds.roundOf).toContain("{n}");
      expect(words.rounds.losersRound).toContain("{n}");
      checked++;
    }
    expect(checked).toBe(4);
  });

  // The channel's live scene draws a sport's own match clock with the stream overlay's words for a period, an interval and a
  // shoot-out (`clock-goal/labels.ts`), so the words arrive with the rest, in the page's one language (Task 6).
  it("carries the overlay's clock words, every key, in each language", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const { clock } = channelWords(locale);
      expect(Object.keys(clock).sort(), locale).toEqual([...PLAY_WORD_KEYS].sort());
      for (const key of PLAY_WORD_KEYS) {
        expect(clock[key], `${locale} ${key}`).toBe(PUBLIC[locale][key]);
        expect(clock[key], `${locale} ${key}`).toEqual(expect.any(String));
        checked++;
      }
    }
    expect(checked).toBe(PLAY_WORD_KEYS.length * 4);
    expect(PLAY_WORD_KEYS.length, "premise: there are clock words to carry").toBeGreaterThan(0);
  });

  // The kiosk chrome the signed-in and Present screens mount (full screen, the screen-awake fallback) is the hall TV's own three
  // words, read from each language's public dictionary (the old board's `slideshow-kiosk` words claim, ported here).
  it("the kiosk chrome's three words are the hall TV's own, in each of the four languages", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      expect(channelWords(locale).kiosk, locale).toEqual({
        fullscreenEnter: PUBLIC[locale]["tv.fullscreen.enter"],
        fullscreenExit: PUBLIC[locale]["tv.fullscreen.exit"],
        wakeLockUnsupported: PUBLIC[locale]["tv.wakeLock.unsupported"],
      });
      // The product's own reader of the same words (the court screens use it) answers the same.
      expect(channelWords(locale).kiosk, `${locale}: the court screens' reader`).toEqual(kioskWordsFrom(PUBLIC[locale] as unknown as Dict));
      for (const word of Object.values(channelWords(locale).kiosk)) {
        expect(word, locale).toEqual(expect.any(String));
        expect(word.trim(), locale).not.toBe("");
        // A word read from the wrong place would come back as the key itself.
        expect(word, locale).not.toMatch(/^tv\./);
      }
      checked++;
    }
    expect(checked).toBe(4);
    // Not English under another name: the differential the check above could not see.
    for (const locale of ["es", "fr", "nl"] as const) expect(channelWords(locale).kiosk.fullscreenEnter, locale).not.toBe(channelWords("en").kiosk.fullscreenEnter);
  });

  // `desk.needsYou.unscheduled.sub` tells the organiser what this screen shows for a match with no time.
  it("TBC is the word the desk says the slideshow shows, in every language", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const desk = UI[locale]["desk.needsYou.unscheduled.sub"]!;
      expect(desk.toLocaleLowerCase(locale), locale).toContain(channelWords(locale).tbc.toLocaleLowerCase(locale));
      checked++;
    }
    expect(checked).toBe(4);
  });
});
