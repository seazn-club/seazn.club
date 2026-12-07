// The player-copy scanner (plan limits PR 2, task B4): no plan wording reaches a player. The scanner is what the smoke sweep and the
// e2e sweep point at every public page, so it is tested here on its own: it must FLAG an upgrade sentence in each language, PASS the
// copy a player is meant to read, and COUNT what it read (an empty page is a finding of the sweep, never a clean one).
//
// Expected values come from the dictionaries (the organiser's own plan-cap sentences, the player's own capacity sentences), never
// from a table typed here; the one typed table is the brief's own example, "Upgrade to Pro", written once per language.
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { planCapFragments, scanPlayerCopy, assertPlayerCopyClean } from "@/lib/player-plan-copy";

const DICTS = { en: enUi as Record<string, string>, es: esUi as Record<string, string>, fr: frUi as Record<string, string>, nl: nlUi as Record<string, string> };
const LOCALES = ["en", "es", "fr", "nl"] as const;
const fragments = Object.fromEntries(LOCALES.map((l) => [l, planCapFragments(DICTS[l])])) as Record<(typeof LOCALES)[number], string[]>;
const scan = (locale: (typeof LOCALES)[number], text: string) => scanPlayerCopy([{ where: `${locale} page`, locale, text }], { fragments });

/** The brief's own example, "Upgrade to Pro", in each language the product speaks. */
const UPGRADE_TO_PRO: Record<(typeof LOCALES)[number], string> = {
  en: "Upgrade to Pro", es: "Mejorar a Pro", fr: "Passer à Pro", nl: "Upgraden naar Pro",
};

describe("flags an upgrade sentence in every language", () => {
  it.each(LOCALES)("%s: 'Upgrade to Pro' (and the dictionary's own Go Pro buttons) are findings", (locale) => {
    const texts = [UPGRADE_TO_PRO[locale], DICTS[locale]["upgrade.proCard.cta"]!, DICTS[locale]["upgrade.proCard.ctaNoTrial"]!];
    let flagged = 0;
    for (const text of texts) {
      const out = scan(locale, `Spring Open · Entries close soon. ${text}. Good luck!`);
      expect(out.findings.length, `${locale}: ${text}`).toBeGreaterThan(0);
      flagged++;
    }
    expect(flagged, "anti-vacuity: three sentences per language").toBe(3);
  });

  it("every organiser plan-cap sentence is a finding on a player's page in its own language (the notice never leaks)", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const keys = Object.keys(DICTS[locale]).filter((k) => k.startsWith("planCap.") && k !== "planCap.raise" && k !== "planCap.waitingLink");
      expect(keys.length, `${locale}: the plan-cap sentences exist`).toBeGreaterThan(10);
      for (const key of keys) {
        const sentence = DICTS[locale][key]!.replace(/\{[a-z]+\}/g, "7");
        const out = scan(locale, `Division B. ${sentence}`);
        expect(out.findings.length, `${locale} ${key}: ${sentence}`).toBeGreaterThan(0);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every key in every language was read").toBeGreaterThan(60);
  });

  it("an English plan sentence on a Spanish, French or Dutch page is a finding too (an untranslated string leaks in English)", () => {
    let flagged = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const out = scan(locale, `Division B. ${UPGRADE_TO_PRO.en}. Buena suerte.`);
      expect(out.findings.length, `${locale}: English wording on a ${locale} page`).toBeGreaterThan(0);
      expect(out.findings[0]!.locale, "the finding names the page's own language").toBe(locale);
      flagged++;
    }
    expect(flagged, "anti-vacuity: three languages").toBe(3);
  });

  it("the fragments are read from the dictionaries: every language has some, and none is short enough to match ordinary words", () => {
    for (const locale of LOCALES) {
      expect(fragments[locale].length, locale).toBeGreaterThan(10);
      for (const f of fragments[locale]) expect(f.length, `${locale}: ${f}`).toBeGreaterThanOrEqual(12);
    }
  });
});

describe("passes what a player is meant to read", () => {
  it.each(LOCALES)("%s: the full-division and waiting-list sentences are clean", (locale) => {
    const d = DICTS[locale];
    const texts = [
      d["register.capacity.fullWaitlist"]!,
      d["register.capacity.fullWaitlistCount"]!.replace("{count}", "3"),
      d["register.status.waitlistPosition"]!.replace("{n}", "2"),
      d["status.waitlisted.body"]!,
    ];
    let clean = 0;
    for (const text of texts) {
      const out = scan(locale, text);
      expect(out.findings, `${locale}: ${text}`).toEqual([]);
      clean++;
    }
    expect(clean).toBe(4);
  });

  it("'Full · join the waiting list' passes in English", () => {
    expect(scan("en", "Full · join the waiting list").findings).toEqual([]);
  });

  it("names that merely contain a plan's name are not plan wording (a club called Community Cup, a Pro Series league)", () => {
    expect(scan("en", "Community Cup · Pro Series Spring Open · 12 places left").findings).toEqual([]);
  });
});

describe("counts what it read", () => {
  it("an empty page is counted as empty, and is still a page read", () => {
    const out = scan("en", "");
    expect(out).toEqual({ checked: 1, empty: 1, findings: [] });
  });
  it("a page of nothing but whitespace is empty too", () => {
    expect(scan("fr", "  \n  ").empty).toBe(1);
  });
  it("several pages: every one is counted, the empty ones and the clean ones apart", () => {
    const out = scanPlayerCopy(
      [
        { where: "a", locale: "en", text: "Spring Open" },
        { where: "b", locale: "en", text: "" },
        { where: "c", locale: "nl", text: "Vol · schrijf je in op de wachtlijst" },
      ],
      { fragments },
    );
    expect(out).toEqual({ checked: 3, empty: 1, findings: [] });
  });
  it("a finding names where it was found, in which language and what matched", () => {
    const out = scan("en", "Spring Open. Upgrade to Pro");
    expect(out.findings[0]).toMatchObject({ where: "en page", locale: "en" });
    expect(out.findings[0]!.match.toLowerCase()).toContain("upgrade");
  });
});

describe("assertPlayerCopyClean: zero pages, an empty page or a finding all fail", () => {
  it("passes a clean sweep that read enough pages", () => {
    expect(() => assertPlayerCopyClean({ checked: 8, empty: 0, findings: [] }, 8)).not.toThrow();
  });
  it("fails when it read fewer pages than it should (zero checked is a failure)", () => {
    expect(() => assertPlayerCopyClean({ checked: 0, empty: 0, findings: [] }, 8)).toThrow(/checked 0 pages/);
    expect(() => assertPlayerCopyClean({ checked: 7, empty: 0, findings: [] }, 8)).toThrow(/checked 7 pages/);
  });
  it("fails on an empty page", () => {
    expect(() => assertPlayerCopyClean({ checked: 8, empty: 1, findings: [] }, 8)).toThrow(/empty/);
  });
  it("fails on a finding, naming it", () => {
    expect(() => assertPlayerCopyClean({ checked: 8, empty: 0, findings: [{ where: "register", locale: "en", match: "Upgrade" }] }, 8)).toThrow(/register/);
  });
});
