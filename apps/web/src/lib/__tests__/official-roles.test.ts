// The roles an official holds, as /me's Officiating tab writes them, in the reader's language.
import { describe, expect, it } from "vitest";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { ALL_OFFICIAL_ROLES } from "../official-roles";
import { officialRolesText } from "../official-role-names";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import enMail from "@/dictionaries/en/emails.json";
import esMail from "@/dictionaries/es/emails.json";
import frMail from "@/dictionaries/fr/emails.json";
import nlMail from "@/dictionaries/nl/emails.json";

const UI: Record<Locale, Dict> = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as Record<Locale, Dict>;
const MAIL = { en: enMail, es: esMail, fr: frMail, nl: nlMail } as unknown as Record<Locale, Record<string, string>>;

describe("officialRolesText", () => {
  it("every preset role reads on the page as it does in the mail about it", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const role of ALL_OFFICIAL_ROLES) {
        const inMail = MAIL[locale][`officialRole.${role}`];
        expect(inMail, `${locale} ${role}`).toBeTruthy();
        expect(officialRolesText([role], UI[locale], locale), `${locale} ${role}`).toBe(inMail);
        checked++;
      }
    }
    expect(checked).toBe(ALL_OFFICIAL_ROLES.length * LOCALES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("two roles are one phrase in each language; a role named twice is said once; a typed role keeps its capital", () => {
    const both = (locale: Locale) => officialRolesText(["umpire", "scorer"], UI[locale], locale);
    expect(LOCALES.map((l) => [l, both(l)])).toEqual(
      LOCALES.map((l) => [l, { en: "Umpire and scorer", es: "Árbitro y anotador", fr: "Arbitre et marqueur", nl: "Scheidsrechter en scorer" }[l]]),
    );
    expect(officialRolesText(["line_umpire", "line_umpire"], UI.en, "en")).toBe("Line umpire");
    const refereeAndUmpire = (locale: Locale) => officialRolesText(["referee", "umpire"], UI[locale], locale);
    expect(LOCALES.map((l) => [l, refereeAndUmpire(l)]), "one name for both, said once").toEqual(
      LOCALES.map((l) => [l, { en: "Referee and umpire", es: "Árbitro", fr: "Arbitre", nl: "Scheidsrechter" }[l]]),
    );
    expect(officialRolesText(["umpire", "VAR"], UI.en, "en")).toBe("Umpire and VAR");
  });
});
