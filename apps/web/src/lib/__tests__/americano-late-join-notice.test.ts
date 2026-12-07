// W7a app PR B Task 10 (R24 pick 6 "A"; RB7-O5, O6; Task 8 m3): the sentence the add form says before a late join into a drawn americano.
// Sentences come from each locale's dictionary, the pick's English typed by hand once (the copy the owner picked).
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { americanoLateJoinNotice } from "@/lib/americano-late-join-notice";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";

const DICTS: Record<Locale, Dict> = { en, es, fr, nl } as Record<Locale, Dict>;
const msgIn = (locale: Locale) => ((key: string, vars?: Record<string, string | number>) => t(DICTS[locale], key as never, vars)) as never;

describe("R24 pick 6 the late-join notice", () => {
  it("R24 pick 6: the picked sentence, and the button reads Add and redraw", () => {
    const n = americanoLateJoinNotice({ firstRound: 5, lastRound: 7 }, "Ivy Moreno", msgIn("en"));
    expect(n).toEqual({ text: "Rounds 5–7 will be redrawn to seat Ivy Moreno. Rounds 1–4 stay as they are.", redraws: true });
    expect((en as Record<string, string>)["entrants.americanoLate.submit"]).toBe("Add and redraw");
  });

  it("the edges: round 1 redrawn (nothing stays), one round redrawn, one round stays, no name typed yet", () => {
    const m = msgIn("en");
    expect(americanoLateJoinNotice({ firstRound: 1, lastRound: 5 }, "Ivy", m).text).toBe("Rounds 1–5 will be redrawn to seat Ivy.");
    expect(americanoLateJoinNotice({ firstRound: 7, lastRound: 7 }, "Ivy", m).text).toBe("Round 7 will be redrawn to seat Ivy. Rounds 1–6 stay as they are.");
    expect(americanoLateJoinNotice({ firstRound: 2, lastRound: 5 }, "Ivy", m).text).toBe("Rounds 2–5 will be redrawn to seat Ivy. Round 1 stays as it is.");
    expect(americanoLateJoinNotice({ firstRound: 2, lastRound: 5 }, "  ", m).text).toContain("to seat the new player.");
  });

  it("Task 8 m3: every round started - no 'Rounds 8–7', no rounds left to redraw, a plain Add", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const n = americanoLateJoinNotice({ firstRound: 8, lastRound: 7 }, "Ivy", msgIn(locale));
      expect(n.redraws, locale).toBe(false);
      expect(n.text, locale).toBe(t(DICTS[locale], "entrants.americanoLate.noneLeft" as never, { name: "Ivy" }));
      expect(n.text, `${locale}: never a backwards range`).not.toMatch(/8\s*[–-]\s*7|8 à 7/);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every locale says each case in its own words, naming the player", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const plan of [{ firstRound: 5, lastRound: 7 }, { firstRound: 7, lastRound: 7 }, { firstRound: 2, lastRound: 5 }, { firstRound: 1, lastRound: 5 }]) {
        const n = americanoLateJoinNotice(plan, "Ivy Moreno", msgIn(locale));
        expect(n.redraws).toBe(true);
        expect(n.text, `${locale} ${JSON.stringify(plan)}`).toContain("Ivy Moreno");
        expect(n.text).toContain(String(plan.firstRound));
        if (locale !== "en") expect(n.text).not.toBe(americanoLateJoinNotice(plan, "Ivy Moreno", msgIn("en")).text);
        checked++;
      }
    }
    expect(checked).toBe(16);
  });
});
