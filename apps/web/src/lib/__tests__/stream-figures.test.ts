// The two streaming figures the marketing pages quote: how long one credit's match may run, and the sizes of the credit packs.
// Both are READ from their one authority (`MAX_DURATION_MINUTES` in server/relay/config.ts, `STREAM_CREDIT_PACKS` in
// lib/stream-credit-packs.ts), never typed into a page. The differential cases mock the source with a figure that is NOT
// today's, so a page that kept a typed "3 hours" or "1 · 5 · 20" fails here instead of agreeing with the constant by luck.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ minutes: 180, sizes: [1, 5, 20] as number[], reuseHours: 24, restarts: 3 }));

vi.mock("@/server/relay/config", () => ({
  get MAX_DURATION_MINUTES() {
    return h.minutes;
  },
  get CREDIT_REUSE_HOURS() {
    return h.reuseHours;
  },
  get FREE_RESTARTS_PER_WINDOW() {
    return h.restarts;
  },
}));
vi.mock("@/lib/stream-credit-packs", () => ({
  get STREAM_CREDIT_PACKS() {
    return h.sizes.map((credits) => ({ size: credits, credits }));
  },
}));

import { streamLength, streamPackLine, streamRestartRule, UI_LENGTH_KEYS } from "../stream-figures";
import type { Dict, Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

const DICTS: Record<Locale, Dict> = { en, es, fr, nl } as unknown as Record<Locale, Dict>;
// The in-product surfaces (the buy tiles, the Phone tab, the ended chip) read the `ui` dictionary, which carries its own copy of
// the two unit plurals under `UI_LENGTH_KEYS`. The words must be the marketing ones, in every locale.
const UI_DICTS: Record<Locale, Dict> = { en: uiEn, es: uiEs, fr: uiFr, nl: uiNl } as unknown as Record<Locale, Dict>;
const LOCALES: Locale[] = ["en", "es", "fr", "nl"];

describe("streamLength", () => {
  // THE RULE (stated once, here and in lib/stream-figures.ts): the cap is said in HOURS when it is at least an hour and exact to
  // one decimal (a multiple of 6 minutes: 60, 90, 150, 180, 126), and in MINUTES otherwise (45, 100), so a figure is never
  // rounded: 100 minutes is "100 minutes", not "1.7 hours" (which is 102). The unit word is a dictionary plural, picked by
  // Intl.PluralRules for the page's locale, and the number is formatted in that locale's own mark.
  //
  // Every expectation below is worked by hand from CLDR, not read back from the function: English and Spanish are singular only
  // for exactly 1 (1.5 is "other"); French is singular for 0 and 1 and up to, not including, 2, so 1,5 takes the singular
  // ("1,5 heure") and 2,5 the plural; Dutch "uur" is the same word in both forms.
  const CASES: [number, Record<Locale, string>][] = [
    [60, { en: "1 hour", es: "1 hora", fr: "1 heure", nl: "1 uur" }],
    [90, { en: "1.5 hours", es: "1,5 horas", fr: "1,5 heure", nl: "1,5 uur" }],
    [150, { en: "2.5 hours", es: "2,5 horas", fr: "2,5 heures", nl: "2,5 uur" }],
    [180, { en: "3 hours", es: "3 horas", fr: "3 heures", nl: "3 uur" }],
    [126, { en: "2.1 hours", es: "2,1 horas", fr: "2,1 heures", nl: "2,1 uur" }],
    [100, { en: "100 minutes", es: "100 minutos", fr: "100 minutes", nl: "100 minuten" }],
    [45, { en: "45 minutes", es: "45 minutos", fr: "45 minutes", nl: "45 minuten" }],
    // Below an hour AND a multiple of 6 minutes: 30 is 0.5 hours and 54 is 0.9 hours by arithmetic, so only the `>= 60` floor keeps
    // them in minutes ("30 minutes", never "0.5 hours" / "0,5 heure"). 45, 100 and 1 are not multiples of 6 and never reach the
    // floor, so these two are the cases that kill its removal.
    [30, { en: "30 minutes", es: "30 minutos", fr: "30 minutes", nl: "30 minuten" }],
    [54, { en: "54 minutes", es: "54 minutos", fr: "54 minutes", nl: "54 minuten" }],
    [1, { en: "1 minute", es: "1 minuto", fr: "1 minute", nl: "1 minuut" }],
  ];

  it("says the cap in the locale's own number mark and plural, for every case, in all four locales", () => {
    let checked = 0;
    for (const [minutes, want] of CASES) {
      h.minutes = minutes;
      for (const locale of LOCALES) {
        expect(streamLength(DICTS[locale], locale), `${minutes} minutes in ${locale}`).toBe(want[locale]);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: every case in every locale").toBe(CASES.length * LOCALES.length);
  });

  it("says the same words from the in-product `ui` dictionary, for every case, in all four locales", () => {
    let checked = 0;
    for (const [minutes, want] of CASES) {
      h.minutes = minutes;
      for (const locale of LOCALES) {
        expect(streamLength(UI_DICTS[locale], locale, UI_LENGTH_KEYS), `ui: ${minutes} minutes in ${locale}`).toBe(want[locale]);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: every case in every locale").toBe(CASES.length * LOCALES.length);
  });

  it("never rounds: 100 minutes is not 1.7 hours, in any locale", () => {
    h.minutes = 100;
    for (const locale of LOCALES) expect(streamLength(DICTS[locale], locale), locale).not.toMatch(/1[.,]7/);
  });

  it("follows the constant: two different durations give two different answers", () => {
    h.minutes = 180;
    const three = streamLength(DICTS.en, "en");
    h.minutes = 300;
    expect(streamLength(DICTS.en, "en")).not.toBe(three);
  });

  it("refuses a duration that is not a positive whole number of minutes rather than printing 'NaN hours'", () => {
    const bad = [0, -60, Number.NaN, Number.POSITIVE_INFINITY, 90.5];
    for (const value of bad) {
      h.minutes = value;
      expect(() => streamLength(DICTS.en, "en"), String(value)).toThrow(/stream length/i);
    }
    expect(bad.length, "anti-vacuity").toBe(5);
  });
});

describe("streamRestartRule: the free-restart figures, from the relay's own constants", () => {
  it("says the window in each locale's hour words and hands the count through (checked=8)", () => {
    // Figures that are NOT today's, so a typed "24 hours" / "3 times" fails here.
    h.reuseHours = 48;
    h.restarts = 5;
    const words: Record<Locale, string> = { en: "48 hours", es: "48 horas", fr: "48 heures", nl: "48 uur" };
    let checked = 0;
    for (const locale of LOCALES) {
      expect(streamRestartRule(UI_DICTS[locale], locale, UI_LENGTH_KEYS), locale).toEqual({ window: words[locale], times: 5 });
      checked++;
    }
    // One hour is the singular (French takes it below 2 as well).
    h.reuseHours = 1;
    const one: Record<Locale, string> = { en: "1 hour", es: "1 hora", fr: "1 heure", nl: "1 uur" };
    for (const locale of LOCALES) {
      expect(streamRestartRule(UI_DICTS[locale], locale, UI_LENGTH_KEYS).window, locale).toBe(one[locale]);
      checked++;
    }
    expect(checked).toBe(8);
    h.reuseHours = 24;
    h.restarts = 3;
  });
});

describe("streamPackLine", () => {
  it("joins every pack's credit count, in catalogue order", () => {
    h.sizes = [1, 5, 20];
    expect(streamPackLine()).toBe("1 · 5 · 20");
    h.sizes = [2, 10, 50];
    expect(streamPackLine()).toBe("2 · 10 · 50");
  });

  it("prints one pack, and refuses an empty catalogue instead of printing a blank stub", () => {
    h.sizes = [7];
    expect(streamPackLine()).toBe("7");
    h.sizes = [];
    expect(() => streamPackLine()).toThrow(/no stream credit packs/i);
  });
});
