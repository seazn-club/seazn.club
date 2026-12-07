// The words an organiser reads about the plan's entrant limit (plan limits PR 2: B3's builder line, B4's desk notice), pinned
// where the dictionaries are the only source: where a sentence may break, and what a sentence with no figure may promise.
// Pure: reads the four dictionaries, no database, no render.
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

const LOCALES = [
  { locale: "en", ui: enUi as Record<string, string> },
  { locale: "es", ui: esUi as Record<string, string> },
  { locale: "fr", ui: frUi as Record<string, string> },
  { locale: "nl", ui: nlUi as Record<string, string> },
] as const;

const NBSP = " ";
/** A sentence with its placeholders filled by plain digits, so what is left is the words and the spaces between them. */
const filled = (text: string) => text.replaceAll("{cap}", "32").replaceAll("{max}", "4096");

describe("the builder's Community line (B3 wording): where it may break", () => {
  const KEYS = ["divBuilder.card.capCommunity", "divBuilder.card.capCommunityNoMax"] as const;

  it("in every language the only place the line may break is after the separator, before 'Pro' (never between 'up to' and a number)", () => {
    let checked = 0;
    for (const { locale, ui } of LOCALES) {
      for (const key of KEYS) {
        const text = filled(ui[key]!);
        const breakable = [...text].map((ch, i) => (ch === " " ? i : -1)).filter((i) => i >= 0);
        expect(breakable, `${locale} ${key}: exactly one ordinary space, so exactly one place to break`).toHaveLength(1);
        const at = breakable[0]!;
        expect(text.slice(at - 1, at), `${locale} ${key}: the break follows the separator`).toBe("·");
        expect(text.slice(at + 1, at + 4), `${locale} ${key}: the break falls before "Pro"`).toBe("Pro");
        // The two halves hold their own words together with the non-breaking space (a regular space would be counted above).
        expect(text.split(" ")[0]!.includes(NBSP), `${locale} ${key}: the first half is held together`).toBe(true);
        expect(text.split(" ")[1]!.includes(NBSP), `${locale} ${key}: the Pro half is held together`).toBe(true);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: two sentences in four languages").toBe(KEYS.length * LOCALES.length);
  });
});

describe("the builder's Community line (B3 wording): a format with no maximum does not promise one", () => {
  it("English: Pro has no limit, in the owner's words", () => {
    // The owner's sentence (task B4 addendum, 2026-12-07), written out; the non-breaking spaces are read as plain ones.
    expect(enUi["divBuilder.card.capCommunityNoMax"]!.replaceAll(NBSP, " ")).toBe("Community: up to {cap} entrants · Pro: no limit");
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
