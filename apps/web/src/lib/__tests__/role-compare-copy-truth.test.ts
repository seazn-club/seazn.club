// Truth-in-copy guard for the /for/* role pages and /compare/spreadsheets, all four locales (PR #1428 review).
// Each rule pins one thing the pages promised that the product does not do. The premise of each rule is read from the product
// (its own UI strings or source), so a product that gains the feature reds the premise and sends someone to the copy.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LOCALES } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

type Dict = Record<string, string>;
const COPY: Record<string, Dict> = { en, es, fr, nl };
const UI: Record<string, Dict> = { en: uiEn, es: uiEs, fr: uiFr, nl: uiNl };

const NOTIFY: Record<string, RegExp> = {
  en: /notif|never miss/i,
  es: /notifica|avisa/i,
  fr: /notif|prévenu/i,
  nl: /melding|notificatie|bericht/i,
};
const ARRIVALS: Record<string, RegExp> = { en: /check.?in|walk.?in/i, es: /llegada|check.?in/i, fr: /arrivée|check.?in|pointage/i, nl: /check.?in/i };
const BROWSER: Record<string, RegExp> = { en: /browser/i, es: /navegador/i, fr: /navigateur/i, nl: /browser/i };
const OFFLINE: Record<string, RegExp> = { en: /offline/i, es: /offline|sin conexión/i, fr: /hors ligne/i, nl: /offline/i };

describe("role and compare pages promise only what the product does", () => {
  it("covers every locale", () => {
    expect(Object.keys(COPY).sort()).toEqual([...LOCALES].sort());
  });

  it.each([...LOCALES])("%s: a court call is not sold as notifying anyone", (lang) => {
    expect(UI[lang]!["matchDay.sheet.notify"], "premise: Match Day says players are not notified").toBeTruthy();
    for (const key of ["for.venues.demo.s1.cadence", "for.counties.road.2.p"]) {
      expect(COPY[lang]![key], key).toBeTruthy();
      expect(COPY[lang]![key], key).not.toMatch(NOTIFY[lang]!);
    }
  });

  it.each([...LOCALES])("%s: check-in is the match page's QR button, not a Match Day switch", (lang) => {
    const button = UI[lang]!["checkinQr.button"]!;
    expect(button, "premise: the product's check-in button").toBeTruthy();
    expect(COPY[lang]!["for.venues.faq.3.a"]).toContain(button);
    expect(COPY[lang]!["for.venues.road.2.p"]).not.toMatch(ARRIVALS[lang]!);
  });

  it.each([...LOCALES])("%s: offline scoring is not sold as needing the Android app", (lang) => {
    expect(UI[lang]!["scorepad.queue.offline"], "premise: the browser pad queues offline").toBeTruthy();
    const d = COPY[lang]!;
    expect(d["for.venues.phones.lede"]).toMatch(BROWSER[lang]!);
    expect(d["compare.spreadsheets.phones.2.p"]).toMatch(BROWSER[lang]!);
    for (const key of ["for.venues.phones.2.h", "compare.spreadsheets.phones.2.h"]) {
      expect(d[key], key).toBeTruthy();
      expect(d[key], key).not.toMatch(/android/i);
    }
    // The answer's first sentence names what needs the app: offline scoring is not in it.
    const needsApp = d["for.venues.faq.1.a"]!.split(". ")[0]!;
    expect(needsApp).toMatch(/android/i);
    expect(needsApp).not.toMatch(OFFLINE[lang]!);
  });

  it.each([...LOCALES])("%s: entrant import is sold as CSV only", (lang) => {
    const panel = readFileSync("src/components/v2/entrants-panel.tsx", "utf8");
    expect(panel, "premise: the file input takes CSV only").toContain('accept=".csv,text/csv"');
    const answer = COPY[lang]!["compare.spreadsheets.faq.2.a"]!;
    expect(answer).toMatch(/CSV/);
    expect(answer).not.toMatch(/excel|xlsx/i);
  });
});
