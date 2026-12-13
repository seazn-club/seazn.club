// The words an organiser reads about the plan's entrant limit (plan limits PR 2: B3's builder line, B4's desk notice), pinned
// where the dictionaries are the only source: where a sentence may break, and what a sentence with no figure may promise.
// Pure: reads the four dictionaries, no database, no render.
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { featureReason } from "@/lib/feature-copy";

const LOCALES = [
  { locale: "en", ui: enUi as Record<string, string> },
  { locale: "es", ui: esUi as Record<string, string> },
  { locale: "fr", ui: frUi as Record<string, string> },
  { locale: "nl", ui: nlUi as Record<string, string> },
] as const;

const NBSP = "\u00a0";
/** A sentence with its placeholders filled by realistic figures (Community's cap, the format's grouped maximum), so what is left is the
 *  words and the spaces between them. */
const filled = (text: string) => text.replaceAll("{cap}", "32").replaceAll("{max}", "4,096");

describe("the builder's Community line: where it may break", () => {
  const KEYS = ["divBuilder.card.capCommunity", "divBuilder.card.capCommunityNoMax"] as const;
  /** The line's box at 320 px is 172 px wide (measured in the page, 12 px Geist: the card's padding and icon come off the 320). The
   *  widest glyphs in these sentences are about 7 px, and a piece must leave 15% spare so another font (Linux's rendering is a few px
   *  wider) never cuts it: 172 x 0.85 / 7 = 20 characters. The browser measurement in the task report is the real proof; this is the
   *  regression guard on it. */
  const LONGEST_PIECE_CHARS = 20;

  it("in every language a break may fall before 'Pro' and between words, never before the separator or between a number and the word ahead of it", () => {
    let checked = 0;
    for (const { locale, ui } of LOCALES) {
      for (const key of KEYS) {
        const raw = ui[key]!;
        const text = filled(raw);
        expect(text, `${locale} ${key}: no ordinary space before the separator (a line never starts with it)`).not.toContain(" \u00b7");
        expect(text, `${locale} ${key}: the separator stays on the word before it; the break may fall right after it, before Pro`).toContain(`${NBSP}\u00b7 Pro`);
        expect(raw, `${locale} ${key}: Community's figure is tied to the word before it`).toMatch(new RegExp(`${NBSP}\\{cap\\}`));
        if (key === KEYS[0]) expect(raw, `${locale} ${key}: the format's maximum is tied to the word before it`).toMatch(new RegExp(`${NBSP}\\{max\\}`));
        const proHalf = text.split("\u00b7 ")[1]!;
        expect(proHalf.includes(" "), `${locale} ${key}: the Pro half is one piece`).toBe(false);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: two sentences in four languages").toBe(KEYS.length * LOCALES.length);
  });

  it("in every language no unbreakable piece is longer than the box at 320 px can hold with room to spare", () => {
    let pieces = 0;
    for (const { locale, ui } of LOCALES) {
      for (const key of KEYS) {
        for (const piece of filled(ui[key]!).split(" ")) {
          expect([...piece].length, `${locale} ${key}: "${piece.replaceAll(NBSP, "~")}"`).toBeLessThanOrEqual(LONGEST_PIECE_CHARS);
          pieces++;
        }
      }
    }
    // Five or six pieces a sentence: a split that found one piece per sentence would be reading the wrong space.
    expect(pieces, "anti-vacuity: every sentence in four languages broke into several pieces").toBeGreaterThanOrEqual(KEYS.length * LOCALES.length * 4);
  });
});

describe("the builder's Community line (B3 wording): a format with no maximum does not promise one", () => {
  it("English: Pro has no limit, in the owner's words", () => {
    // The owner's sentence (task B4 addendum, 2026-12-07), written out; the non-breaking spaces are read as plain ones.
    expect(enUi["divBuilder.card.capCommunityNoMax"]!.replaceAll(NBSP, " ")).toBe("Community: up to {cap} teams or players · Pro: no limit");
  });

  it("every language: the Pro half names no maximum and carries no figure", () => {
    let checked = 0;
    for (const { locale, ui } of LOCALES) {
      const proHalf = ui["divBuilder.card.capCommunityNoMax"]!.split("· ")[1]!;
      expect(proHalf, `${locale}: the Pro half is its own words`).toMatch(/^Pro/);
      expect(proHalf, `${locale}: no maximum is promised`).not.toMatch(/m[aá]x/i);
      expect(proHalf, `${locale}: no figure is promised`).not.toMatch(/[{}\d]/);
      // And it differs from the sentence that does carry a figure (the Pro half there ends in the number).
      expect(proHalf, `${locale}: it is not the figure sentence`).not.toBe(ui["divBuilder.card.capCommunity"]!.split("· ")[1]!);
      checked++;
    }
    expect(checked, "anti-vacuity: four languages").toBe(LOCALES.length);
  });
});

// Plan limits PR 4, D8 (owner decision 2026-12-13): the limit counts PLACES, one team, pair or player each, so every sentence an organiser
// reads about it says "teams or players", never "entrants" (a squad's members are not places). The first pass renamed the plan cards; the
// review (M2) found the builder line, the desk strip, the registration capacity note and the pass ladder still saying "entrants".
describe("every sentence about the plan's limit on places says 'teams or players'", () => {
  const KEYS = [
    "divBuilder.card.capCommunity",
    "divBuilder.card.capCommunityNoMax",
    "upgrade.ladder.entrantsCapped",
    "planCap.at",
    "planCap.specialAt",
    "planCap.staffAt",
    "reg.hub.config.capacityOverPlan.one",
    "reg.hub.config.capacityOverPlan.other",
    "upgrade.limit.entrants",
    "templates.gallery.overLimit",
    "reg.promote.planLimit.one",
    "reg.promote.planLimit.other",
    "reg.hub.registrants.createTeam.planLimit.one",
    "reg.hub.registrants.createTeam.planLimit.other",
  ] as const;
  const NEW_WORDS: Record<string, RegExp> = {
    en: /teams? or players?/i,
    es: /equipos? o jugador(es)?/i,
    fr: /équipes? ou joueurs?/i,
    nl: /teams? of spelers?/i,
  };
  const OLD_WORDS: Record<string, RegExp> = { en: /entrant/i, es: /participante/i, fr: /participant/i, nl: /deelnemer/i };

  it("in four languages, with the old word gone", () => {
    let checked = 0;
    for (const { locale, ui } of LOCALES) {
      for (const key of KEYS) {
        const text = ui[key]!;
        expect(text, `${locale} ${key}`).toBeTruthy();
        expect(text, `${locale} ${key}: says teams or players`).toMatch(NEW_WORDS[locale]!);
        expect(text, `${locale} ${key}: no 'entrant' left`).not.toMatch(OLD_WORDS[locale]!);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every key in every language").toBe(KEYS.length * LOCALES.length);
  });

  it("the desk's generic refusal (an English constant, the gate's reason) says it too", () => {
    expect(featureReason("entrants.per_division.max")).toMatch(NEW_WORDS.en!);
    expect(featureReason("entrants.per_division.max")).not.toMatch(OLD_WORDS.en!);
  });
});
